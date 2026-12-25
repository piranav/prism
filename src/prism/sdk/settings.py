"""Describe the experiment configuration for a safe resume."""

import inspect
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path

from .journal import encode

def functions_reached(root):
    """Walk local function references so cached imports still declare their steps."""
    seen = set()
    pending = [root]
    while pending:
        function = pending.pop()
        if not inspect.isfunction(function) or function in seen:
            continue
        seen.add(function)
        yield function
        original = inspect.unwrap(function)
        variables = inspect.getclosurevars(original)
        pending.extend(value for value in (*variables.globals.values(), *variables.nonlocals.values())
                       if inspect.isfunction(value))
        for module in variables.globals.values():
            if inspect.ismodule(module):
                pending.extend(vars(module).get(name) for name in original.__code__.co_names)


def discover_steps(experiment):
    for function in functions_reached(experiment.agent):
        name = getattr(function, "__prism_step__", None)
        if name is not None and name not in experiment.steps:
            experiment.steps.append(name)
    experiment.steps.sort()


def configuration(experiment, path, repeats, healthy_repeats, max_runs, max_steps, timeout):
    roots = [experiment.agent, *(item.function for item in [*experiment.signals, *experiment.faults])]
    files = {path}
    for root in roots:
        for function in functions_reached(root):
            source = inspect.getsourcefile(inspect.unwrap(function))
            if source and Path(source).is_file():
                files.add(Path(source).resolve())
    return {
        "version": 5,
        "files": {str(file): sha256(file.read_bytes()).hexdigest() for file in sorted(files)},
        "source": experiment.source,
        "cases": [encode(asdict(case)) for case in experiment.cases],
        "signals": [signal.metadata() for signal in experiment.signals],
        "have": experiment.have,
        "steps": experiment.steps,
        "faults": [fault.metadata() for fault in experiment.faults],
        "repeats": repeats,
        "healthy_repeats": healthy_repeats,
        "experiment_settings": experiment.settings,
        "max_runs": max_runs,
        "max_steps": max_steps,
        "timeout": timeout,
    }
