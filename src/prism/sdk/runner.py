"""Run healthy cases, then compare their tests against step faults."""

import inspect
import json
from copy import deepcopy
from dataclasses import dataclass, replace

from .api import Case, Fault
from .tracing import Recording, Run, active, error_text, snapshot


PHASES = ("select", "fresh")
HEALTHY = {"id": "healthy", "label": "Healthy", "component": None, "what_we_did": "Ran the agent as usual."}
BUILT_INS = (
    ("empty", "returned nothing", "Check how the step builds its output."),
    ("error", "raised an error", "Check the error from this step and how the caller handles it."),
    ("input_lost", "lost its input", "Check the arguments passed into the step."),
    ("stale", "returned an earlier case's output", "Check that the step refreshes its output for each input."),
)


class RunStopped(ValueError):
    pass


@dataclass(frozen=True)
class Job:
    phase: str
    repeat: int
    case: Case


def render(value):
    if isinstance(value, str):
        return value
    try:
        return json.dumps(value, default=str, ensure_ascii=False)
    except (TypeError, ValueError):
        return repr(value)


async def capture(function, case, fault=None, stale_output=None):
    recording = Recording(fault, stale_output)
    token = active.set(recording)
    error = None
    try:
        output = function(case.input)
        if inspect.isawaitable(output):
            output = await output
    except Exception as exc:
        error = output = error_text(exc)
    finally:
        recording.closed = True
        active.reset(token)
    trace = tuple(replace(entry) for entry in recording.trace)
    return Run(case.input, snapshot(output), snapshot(case.expected), trace, error)


async def score(run, signals, *, healthy_number=None):
    fired, evidence = {}, {}
    for signal in signals:
        try:
            result = signal.function(run)
            if inspect.isawaitable(result):
                await result
        except AssertionError as error:
            evidence[signal.id] = str(error) or "The test assertion failed."
            if healthy_number is not None:
                raise RunStopped(
                    f"Healthy run {healthy_number} failed {signal.id}. {evidence[signal.id]}\n"
                    f"Input: {render(run.input)}\nOutput: {render(run.output)}"
                ) from error
        except Exception as error:
            raise RunStopped(f"Bug in test {signal.id}. {error_text(error)}") from error
        fired[signal.id] = signal.id in evidence
    return fired, evidence


def row(job, condition, run, fired, evidence):
    return {
        "condition": condition,
        "phase": job.phase,
        "repeat": job.repeat,
        "input": run.input,
        "output": render(run.output),
        "fired": fired,
        "evidence": evidence,
        "trace": [
            {"component": entry.name, "input": render(entry.input),
             "output": entry.error if entry.error is not None else render(entry.output)}
            for entry in run.trace
        ],
    }


def stale_values(jobs, baselines, step):
    """Find an earlier healthy output for a different case in the same phase."""
    values = {}
    history = list(zip(jobs, baselines, strict=True))
    for index, (job, baseline) in enumerate(history):
        current = baseline.step(step)
        if current.error or current.output is None:
            continue
        for other, candidate in reversed(history):
            if other.phase != job.phase or other.case.input == job.case.input:
                continue
            earlier = candidate.step(step)
            if not earlier.error and earlier.output is not None and render(earlier.output) != render(current.output):
                try:
                    values[index] = deepcopy(earlier.output)
                except Exception:
                    continue
                break
    return values


def plan_faults(components, experiment, jobs, baselines):
    observed = [{entry.name for entry in run.trace} for run in baselines]
    faults = [
        Fault(f"builtin:{name}:{kind}", name, f"{name} {description}.", fix, kind)
        for name in components for kind, description, fix in BUILT_INS
    ] + experiment.faults
    planned, skipped = [], []
    for fault in faults:
        stale = stale_values(jobs, baselines, fault.step) if fault.kind == "stale" else {}
        eligible = set()
        for index, run in enumerate(baselines):
            if fault.step not in observed[index]:
                continue
            step_run = run.step(fault.step)
            if fault.kind == "empty" and step_run.output is None and step_run.error is None:
                continue
            if fault.kind == "input_lost" and not step_run.has_input:
                continue
            if fault.kind == "stale" and index not in stale:
                continue
            eligible.add(index)
        if eligible:
            planned.append((fault, eligible, stale))
        else:
            reasons = {
                "empty": "the step already returned nothing",
                "input_lost": "the step had no input to remove",
                "stale": "no earlier case had a different output to reuse",
            }
            reason = reasons.get(fault.kind, "the step never ran")
            if not any(fault.step in steps for steps in observed):
                reason = "the step never ran"
            skipped.append(f"Skipped {fault.cause} In {len(baselines)} healthy runs, {reason}.")
    return planned, skipped


async def run_experiment(experiment, repeats, confirm, *, announce=print):
    experiment.validate()
    jobs = [
        Job(phase, repeat_index * len(experiment.cases) + case_index, case)
        for phase in PHASES
        for repeat_index in range(repeats)
        for case_index, case in enumerate(experiment.cases)
    ]
    confirm("healthy", len(jobs), 0)
    rows, baselines = [], []
    for number, job in enumerate(jobs, start=1):
        run = await capture(experiment.agent, job.case)
        if run.error is not None:
            raise RunStopped(
                f"Healthy run {number} crashed.\nInput: {render(run.input)}\nOutput: {render(run.output)}"
            )
        fired, evidence = await score(run, experiment.signals, healthy_number=number)
        baselines.append(run)
        rows.append(row(job, "healthy", run, fired, evidence))

    components = list(dict.fromkeys(entry.name for run in baselines for entry in run.trace))
    planned, skipped = plan_faults(dict.fromkeys([*experiment.steps, *components]), experiment, jobs, baselines)
    for message in skipped:
        announce(message)
    if not planned:
        raise RunStopped(f"No faults fit any step in the {len(baselines)} healthy runs.")
    confirm("with faults", len(planned) * len(jobs), len(jobs))

    for fault, eligible, stale in planned:
        if len(eligible) != len(jobs):
            announce(f"{fault.cause} Applicable to {len(eligible)}/{len(jobs)} matched healthy runs.")
        for index, job in enumerate(jobs):
            run = await capture(experiment.agent, job.case, fault if index in eligible else None, stale.get(index))
            fired, evidence = await score(run, experiment.signals)
            rows.append(row(job, fault.id, run, fired, evidence))

    return {
        "version": 1,
        "source": experiment.source,
        "system": {"name": getattr(experiment.agent, "__name__", type(experiment.agent).__name__),
                   "components": components, "links": []},
        "conditions": [HEALTHY, *(fault.metadata() for fault, _, _ in planned)],
        "signals": [signal.metadata() for signal in experiment.signals],
        "runs": rows,
    }
