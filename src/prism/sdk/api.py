"""Collect the registrations from one experiment file."""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from inspect import getsource
from math import isfinite
from textwrap import dedent
from typing import Callable


@dataclass(frozen=True)
class Case:
    input: str
    expected: dict


@dataclass(frozen=True)
class Signal:
    function: Callable
    cost: float
    step: str | None = None

    @property
    def id(self):
        return self.function.__name__

    def metadata(self):
        label = self.id.replace("_", " ")
        description = self.function.__doc__ or label
        if self.step is not None:
            description = f"For the {self.step} step. {description}"
        metadata = {"id": self.id, "label": label, "checks": description, "cost": self.cost}
        if self.step is not None:
            try:
                metadata["code"] = dedent(getsource(self.function)).strip()
            except (OSError, TypeError):
                pass
        return metadata


@dataclass(frozen=True)
class Fault:
    id: str
    step: str
    cause: str
    fix: str
    kind: str
    function: Callable | None = None

    def metadata(self):
        return {"id": self.id, "label": self.cause, "component": self.step,
                "what_we_did": self.cause, "cause": self.cause, "fix": self.fix}


@dataclass
class Experiment:
    agent: Callable | None = None
    source: str = "recorded"
    cases: list[Case] = field(default_factory=list)
    signals: list[Signal] = field(default_factory=list)
    faults: list[Fault] = field(default_factory=list)
    have: list[str] = field(default_factory=list)
    steps: list[str] = field(default_factory=list)
    settings: dict = field(default_factory=dict)

    def validate(self):
        if self.agent is None or not self.cases or not self.have:
            raise ValueError("Register one agent, at least one case, and at least one existing test.")
        if len({signal.id for signal in self.signals}) != len(self.signals):
            raise ValueError("Give every test and check a unique function name.")
        if len({fault.id for fault in self.faults}) != len(self.faults):
            raise ValueError("Give every custom fault a unique function name.")


_registration = ContextVar("prism_registration", default=None)


@contextmanager
def registration():
    experiment = Experiment()
    token = _registration.set(experiment)
    try:
        yield experiment
    finally:
        _registration.reset(token)


def current():
    experiment = _registration.get()
    if experiment is None:
        raise RuntimeError("Register the experiment in the file passed to Prism's run command.")
    return experiment


def declare_step(name):
    experiment = _registration.get()
    if experiment is not None and name not in experiment.steps:
        experiment.steps.append(name)


def agent(function, *, source="recorded"):
    """Register a callable that takes the case input as its single argument."""
    if not callable(function) or source not in ("recorded", "simulated"):
        raise ValueError("Pass a callable and a source of recorded or simulated.")
    experiment = current()
    if experiment.agent is not None:
        raise ValueError("Register only one agent per experiment.")
    experiment.agent = function
    experiment.source = source
    return function


def case(input, *, expected=None):
    """Add an input and optional expected facts for its tests."""
    if not isinstance(input, str):
        raise ValueError("Case input must be text.")
    current().cases.append(Case(input, dict(expected) if expected is not None else {}))


def _register_signal(function, cost, step_name=None):
    if type(cost) not in (int, float) or not isfinite(cost) or cost <= 0:
        raise ValueError("Test cost must be a positive, finite number of seconds.")
    experiment = current()
    experiment.signals.append(Signal(function, cost, step_name))
    if step_name is None:
        experiment.have.append(function.__name__)
    return function


def test(function=None, *, cost=1):
    """Register an existing test that Prism should use as the starting point."""
    if function is None:
        return lambda decorated: _register_signal(decorated, cost)
    return _register_signal(function, cost)


def check(*, step, cost=1):
    """Register a check associated with a step that Prism can suggest."""
    if not isinstance(step, str) or not step.strip():
        raise ValueError("Give the check a step name.")
    return lambda function: _register_signal(function, cost, step)


def fault(*, step, cause, fix):
    """Register a custom fault that receives the original function and its arguments."""
    if any(not isinstance(value, str) or not value.strip() for value in (step, cause, fix)):
        raise ValueError("Give the fault a step, cause, and fix.")

    def decorate(function):
        current().faults.append(Fault(f"custom:{function.__name__}", step, cause, fix, "custom", function))
        return function

    return decorate
