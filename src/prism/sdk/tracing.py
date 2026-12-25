"""Record the inputs and outputs of decorated steps in the active run."""

import inspect
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from dataclasses import dataclass, field
from decimal import Decimal
from fractions import Fraction
from functools import wraps
from threading import Lock

from .api import Fault, declare_step


@dataclass
class Step:
    name: str
    input: dict = field(default_factory=dict)
    output: object = None
    error: str | None = None
    has_input: bool = False
    parent: int | None = None
    live: bool = True


@dataclass(frozen=True)
class Run:
    input: str
    output: object
    expected: dict
    trace: tuple[Step, ...]
    error: str | None = None
    links: tuple[tuple[str, str], ...] = ()

    def step(self, name):
        """Return the first call of a step, or an empty record if it was skipped."""
        return next((entry for entry in self.trace if entry.name == name), Step(name))


@dataclass
class Recording:
    fault: Fault | None = None
    stale_output: object = None
    trace: list[Step] = field(default_factory=list)
    applied: bool = False
    closed: bool = False
    declared: set[str] = field(default_factory=set)
    untraced: set[str] = field(default_factory=set)
    links: list[tuple[str, str]] = field(default_factory=list)
    open_steps: set[int] = field(default_factory=set)
    lock: Lock = field(default_factory=Lock, repr=False)


active = ContextVar("prism_active_run", default=None)
_current_step = ContextVar("prism_current_step", default=None)
_missing_substitute = object()
_running = {}
_running_lock = Lock()
_experiment_count = 0
_immutable_values = (type(None), bool, int, float, complex, str, bytes, range, Decimal, Fraction)


@contextmanager
def experiment_scope():
    """Keep substitution active between recordings and across threads."""
    global _experiment_count
    with _running_lock:
        _experiment_count += 1
    try:
        yield
    finally:
        with _running_lock:
            _experiment_count -= 1


def begin(recording):
    with _running_lock:
        _running[id(recording)] = recording


def end(recording):
    with _running_lock:
        _running.pop(id(recording))
        recording.closed = True


def _untraced_call(name):
    """Flag lost trace context and return whether substitution is active."""
    with _running_lock:
        for recording in _running.values():
            if name in recording.declared:
                recording.untraced.add(name)
        return _experiment_count > 0 or bool(_running)


def record_link(source, target):
    recording = active.get()
    if recording is not None and not recording.closed:
        with recording.lock:
            recording.links.append((source, target))


def snapshot(value):
    try:
        return deepcopy(value)
    except Exception:
        # Some application objects, such as clients, cannot be copied.
        return value


def _mutable_references(value):
    seen, references, pending = set(), set(), [value]
    while pending:
        item = pending.pop()
        kind = type(item)
        identity = id(item)
        if kind in _immutable_values or identity in seen:
            continue
        seen.add(identity)
        if kind not in (tuple, frozenset):
            references.add(identity)
        if kind is dict:
            pending.extend(item.keys())
            pending.extend(item.values())
        elif kind in (list, tuple, set, frozenset):
            pending.extend(item)
    return references


def _copy_substitute(name, value):
    try:
        copied = deepcopy(value)
        if _mutable_references(value) & _mutable_references(copied):
            raise TypeError("the copy shares a mutable value")
    except Exception as error:
        raise ValueError(f"Cannot copy the substitute for step {name!r}: {error}. "
                         "Provide a value that supports an independent deep copy.") from error
    return copied


def error_text(error):
    return f"{type(error).__name__}: {error}"


def _replace_input(bound, signature):
    for name, value in bound.arguments.items():
        if name in ("self", "cls"):
            continue
        kind = signature.parameters[name].kind
        if kind is inspect.Parameter.VAR_POSITIONAL:
            bound.arguments[name] = tuple(None for _ in value)
        elif kind is inspect.Parameter.VAR_KEYWORD:
            bound.arguments[name] = dict.fromkeys(value)
        else:
            bound.arguments[name] = None


def _prepare(recording, name, signature, args, kwargs, live):
    bound = signature.bind(*args, **kwargs)
    bound.apply_defaults()
    fault = recording.fault
    with recording.lock:
        applies = live and fault is not None and fault.step == name and not recording.applied
        if applies:
            recording.applied = True
    if applies:
        if fault.kind == "input_lost":
            _replace_input(bound, signature)
            args, kwargs = bound.args, bound.kwargs
    inputs = {key: value for key, value in bound.arguments.items() if key not in ("self", "cls")}
    has_input = any(
        bool(value) if signature.parameters[key].kind in (
            inspect.Parameter.VAR_POSITIONAL, inspect.Parameter.VAR_KEYWORD
        ) else value is not None
        for key, value in inputs.items()
    )
    entry = Step(name, snapshot(inputs), has_input=has_input, live=live)
    return entry, fault if applies else None, args, kwargs


@contextmanager
def _record_step(recording, entry):
    current = _current_step.get()
    with recording.lock:
        if current is not None and current[0] is recording and current[1] in recording.open_steps:
            entry.parent = current[1]
        index = len(recording.trace)
        recording.trace.append(entry)
        recording.open_steps.add(index)
    token = _current_step.set((recording, index))
    try:
        yield
    finally:
        _current_step.reset(token)
        with recording.lock:
            recording.open_steps.remove(index)


def _call(function, fault, recording, args, kwargs):
    if fault is None or fault.kind == "input_lost":
        return function(*args, **kwargs)
    if fault.kind == "empty":
        return None
    if fault.kind == "error":
        raise RuntimeError("The step failed.")
    if fault.kind == "stale":
        return snapshot(recording.stale_output)
    return fault.function(function, *args, **kwargs)


def step(name, *, live=True, substitute=_missing_substitute):
    """Trace a Python function and optionally substitute its result in experiments."""
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Give the step a name.")
    if type(live) is not bool:
        raise ValueError("Use True or False for a step's live setting.")
    if not live and substitute is _missing_substitute:
        raise ValueError("Provide a substitute value for a step with live=False.")
    if live and substitute is not _missing_substitute:
        raise ValueError("Use live=False with a substitute value.")
    if not live:
        substitute = _copy_substitute(name, substitute)

    def decorate(function):
        signature = inspect.signature(function)
        declare_step(name)

        if inspect.iscoroutinefunction(function):
            @wraps(function)
            async def async_step(*args, **kwargs):
                recording = active.get()
                if recording is None or recording.closed:
                    experimenting = _untraced_call(name)
                    if not live and experimenting:
                        return _copy_substitute(name, substitute)
                    return await function(*args, **kwargs)
                entry, fault, args, kwargs = _prepare(recording, name, signature, args, kwargs, live)
                with _record_step(recording, entry):
                    try:
                        output = (_call(function, fault, recording, args, kwargs) if live
                                  else _copy_substitute(name, substitute))
                        if live and inspect.isawaitable(output):
                            output = await output
                    except Exception as error:
                        entry.error = error_text(error)
                        raise
                    entry.output = snapshot(output)
                    return output

            async_step.__prism_step__ = name
            return async_step

        @wraps(function)
        def sync_step(*args, **kwargs):
            recording = active.get()
            if recording is None or recording.closed:
                experimenting = _untraced_call(name)
                if not live and experimenting:
                    return _copy_substitute(name, substitute)
                return function(*args, **kwargs)
            entry, fault, args, kwargs = _prepare(recording, name, signature, args, kwargs, live)
            with _record_step(recording, entry):
                try:
                    output = (_call(function, fault, recording, args, kwargs) if live
                              else _copy_substitute(name, substitute))
                    if fault is not None and fault.kind == "custom" and inspect.isawaitable(output):
                        if inspect.iscoroutine(output):
                            output.close()
                        raise TypeError("Use a synchronous custom fault for a synchronous step.")
                except Exception as error:
                    entry.error = error_text(error)
                    raise
                entry.output = snapshot(output)
                return output

        sync_step.__prism_step__ = name
        return sync_step
    return decorate
