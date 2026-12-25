"""Run healthy cases, then compare their tests against step faults."""

import inspect
import json
from dataclasses import dataclass, replace

from .api import Case, Fault
from .journal import decode, encode
from .tracing import Recording, Run, active, begin, end, error_text, snapshot


PHASES = ("select", "fresh")
HEALTHY = {"id": "healthy", "label": "Healthy", "component": None, "what_we_did": "Ran the agent as usual."}
BUILT_INS = (
    ("empty", "returned nothing", "Check what the {step} returns"),
    ("error", "raised an error", "Check the error from the {step} and how its caller handles it"),
    ("input_lost", "lost its input", "Check the arguments passed to the {step}"),
    ("stale", "returned an earlier case's output", "Check how the {step} refreshes its output for each input"),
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


async def capture(function, case, fault=None, stale_output=None, *, declared=(), announce=print):
    recording = Recording(fault, stale_output, declared=set(declared))
    token = active.set(recording)
    begin(recording)
    error = None
    try:
        output = function(case.input)
        if inspect.isawaitable(output):
            output = await output
    except Exception as exc:
        error = output = error_text(exc)
    finally:
        end(recording)
        active.reset(token)
    for name in sorted(recording.untraced):
        announce(f"Step {name!r} ran without Prism's recording context. Submit it to the thread with "
                 "contextvars.copy_context().run to record it.")
    trace = tuple(replace(entry) for entry in recording.trace)
    return Run(case.input, snapshot(output), snapshot(case.expected), trace, error, tuple(recording.links))


async def score(run, signals, *, healthy_number=None):
    fired, evidence = {}, {}
    for signal in signals:
        try:
            result = signal.function(run)
            if inspect.isawaitable(result):
                await result
        except Exception as error:
            evidence[signal.id] = error_text(error)
            if healthy_number is not None:
                description = (f"Healthy run {healthy_number} failed {signal.id}." if isinstance(error, AssertionError)
                               else f"Bug in test {signal.id}.")
                raise RunStopped(
                    f"{description} {evidence[signal.id]}\n"
                    f"Input: {render(run.input)}\nOutput: {render(run.output)}"
                ) from error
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
        current = baseline.get(step, {})
        if "stale" not in current:
            continue
        for other, candidate in reversed(history):
            if other.phase != job.phase or other.case.input == job.case.input:
                continue
            earlier = candidate.get(step, {})
            if "stale" in earlier and earlier["stale"] != current["stale"]:
                values[index] = decode(earlier["stale"])
                break
    return values


def plan_faults(components, experiment, jobs, baselines):
    faults = [
        Fault(f"builtin:{name}:{kind}", name, f"{name} {description}", fix.format(step=name), kind)
        for name in components for kind, description, fix in BUILT_INS
    ] + experiment.faults
    planned, skipped = [], []
    for fault in faults:
        stale = stale_values(jobs, baselines, fault.step) if fault.kind == "stale" else {}
        eligible = set()
        for index, baseline in enumerate(baselines):
            step_run = baseline.get(fault.step)
            if step_run is None:
                continue
            if fault.kind == "empty" and step_run["empty"]:
                continue
            if fault.kind == "input_lost" and not step_run["has_input"]:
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
                "stale": "no earlier case had a different checkpointable output to reuse",
            }
            reason = reasons.get(fault.kind, "the step never ran")
            if not any(fault.step in steps for steps in baselines):
                reason = "the step never ran"
            skipped.append(f"Skipped {fault.cause}. In {len(baselines)} healthy runs, {reason}.")
    return planned, skipped


def baseline_from(run):
    steps = {}
    for entry in run.trace:
        if entry.name in steps:
            continue
        detail = {"empty": entry.output is None and entry.error is None, "has_input": entry.has_input}
        if entry.output is not None and entry.error is None:
            try:
                detail["stale"] = encode(entry.output)
            except (TypeError, RecursionError):
                pass
        steps[entry.name] = detail
    return steps


def healthy_count(experiment, repeats):
    return len(PHASES) * repeats * len(experiment.cases)


def planned_ceiling(experiment, repeats):
    if not experiment.steps:
        return None
    return healthy_count(experiment, repeats) * (
        1 + len(BUILT_INS) * len(experiment.steps) + len(experiment.faults)
    )


async def run_experiment(experiment, repeats, limit, journal, *, announce=print):
    experiment.validate()
    jobs = [
        Job(phase, repeat_index * len(experiment.cases) + case_index, case)
        for phase in PHASES
        for repeat_index in range(repeats)
        for case_index, case in enumerate(experiment.cases)
    ]
    rows, baselines, links = [], [], []
    saved = tuple(journal.finished)

    def saved_row(job, condition):
        if len(rows) >= len(saved):
            return None
        record = saved[len(rows)]
        entry = record["row"]
        if (entry["condition"], entry["phase"], entry["repeat"]) != (condition, job.phase, job.repeat):
            raise RunStopped("A checkpoint run is out of order.")
        if record.get("stop"):
            raise RunStopped(record["stop"])
        rows.append(entry)
        return record

    for number, job in enumerate(jobs, start=1):
        previous = saved_row(job, "healthy")
        if previous is not None:
            baselines.append(previous["baseline"])
            links.extend(tuple(link) for link in previous.get("links", ()))
            continue
        journal.start(limit)
        run = await capture(experiment.agent, job.case, declared=experiment.steps, announce=announce)
        try:
            if run.error is not None:
                raise RunStopped(
                    f"Healthy run {number} crashed.\nInput: {render(run.input)}\nOutput: {render(run.output)}"
                )
            fired, evidence = await score(run, experiment.signals, healthy_number=number)
        except RunStopped as error:
            journal.finish({"row": row(job, "healthy", run, {}, {}), "stop": str(error)})
            raise
        baseline = baseline_from(run)
        entry = row(job, "healthy", run, fired, evidence)
        journal.finish({"row": entry, "baseline": baseline, "links": run.links})
        baselines.append(baseline)
        links.extend(run.links)
        rows.append(entry)

    components = list(dict.fromkeys(step for baseline in baselines for step in baseline))
    planned, skipped = plan_faults(dict.fromkeys([*experiment.steps, *components]), experiment, jobs, baselines)
    for message in skipped:
        announce(message)
    if not planned:
        raise RunStopped(f"No faults fit any step in the {len(baselines)} healthy runs.")
    total = (1 + len(planned)) * len(jobs)
    ceiling = planned_ceiling(experiment, repeats)
    if ceiling is not None and total > ceiling:
        raise RunStopped(f"Observed extra steps. The run needs {total} agent calls, above the approved {ceiling}.")
    if len(saved) > total:
        raise RunStopped("The checkpoint contains more runs than the experiment planned.")
    needed = journal.attempts + total - max(len(saved), len(rows))
    if needed > limit:
        raise RunStopped(f"The plan needs {needed} agent runs. --max-runs allows {limit}.")

    for fault, eligible, stale in planned:
        if len(eligible) != len(jobs):
            announce(f"{fault.cause}. Applicable to {len(eligible)}/{len(jobs)} matched healthy runs.")
        for index, job in enumerate(jobs):
            if saved_row(job, fault.id) is not None:
                continue
            journal.start(limit)
            run = await capture(experiment.agent, job.case, fault if index in eligible else None, stale.get(index),
                                declared=experiment.steps, announce=announce)
            fired, evidence = await score(run, experiment.signals)
            entry = row(job, fault.id, run, fired, evidence)
            journal.finish({"row": entry})
            rows.append(entry)

    return {
        "version": 1,
        "source": experiment.source,
        "system": {"name": getattr(experiment.agent, "__name__", type(experiment.agent).__name__),
                   "components": components, "links": [list(link) for link in dict.fromkeys(links)]},
        "conditions": [HEALTHY, *(fault.metadata() for fault, _, _ in planned)],
        "signals": [signal.metadata() for signal in experiment.signals],
        "runs": rows,
    }
