"""Trace LangChain chats, tools, and nodes in a compiled LangGraph."""

import inspect
from contextlib import contextmanager
from contextvars import ContextVar
from functools import wraps
from threading import Lock

try:
    from langchain_core.language_models import BaseChatModel
    from langchain_core.messages import BaseMessage, message_to_dict, messages_from_dict
    from langchain_core.runnables import Runnable
    from langchain_core.tools import BaseTool
    from langgraph.pregel import Pregel
except ImportError as error:
    raise ImportError("Install langgraph and langchain-core to use this Prism adapter.") from error

from .api import agent as register_agent
from .api import declare_step
from .tracing import step


_enabled = ContextVar("prism_langchain_enabled", default=False)
_in_boundary = ContextVar("prism_langchain_boundary", default=None)
_lock = Lock()
_users = 0
_originals = {}
_METHODS = ((BaseChatModel, "invoke"), (BaseChatModel, "ainvoke"),
            (BaseTool, "run"), (BaseTool, "arun"))


def _name(instance):
    return f"tool {instance.name}" if isinstance(instance, BaseTool) else f"model {instance.get_name()}"


def _message_payload(value):
    # BaseMessage instances can be restored from the public message format.
    if isinstance(value, BaseMessage):
        return ("langchain-message", message_to_dict(value))
    if _message_encoded(value) or _escaped_value(value):
        return ("langchain-value", value)
    return value


def _message_encoded(value):
    return isinstance(value, tuple) and len(value) == 2 and isinstance(value[0], str) and value[0] == "langchain-message"


def _escaped_value(value):
    return isinstance(value, tuple) and len(value) == 2 and isinstance(value[0], str) and value[0] == "langchain-value"


def _restore_message(value, original):
    if _message_encoded(value):
        if isinstance(original, BaseMessage) and value[1] == message_to_dict(original):
            return original
        return messages_from_dict([value[1]])[0]
    return value[1] if _escaped_value(value) else value


def _instrument_method(original):
    key = list(inspect.signature(original).parameters)[1]

    def prepare(args, kwargs):
        if args:
            return args[0], args[1:], kwargs
        options = dict(kwargs)
        return options.pop(key), (), options

    if inspect.iscoroutinefunction(original):
        @wraps(original)
        async def call_async(instance, *args, **kwargs):
            if not _enabled.get() or _in_boundary.get() is instance:
                return await original(instance, *args, **kwargs)
            value, args, kwargs = prepare(args, kwargs)
            result = None

            @step(_name(instance))
            async def invoke(input):
                nonlocal result
                result = await original(instance, input, *args, **kwargs)
                return _message_payload(result)

            token = _in_boundary.set(instance)
            try:
                return _restore_message(await invoke(value), result)
            finally:
                _in_boundary.reset(token)

        return call_async

    @wraps(original)
    def call_sync(instance, *args, **kwargs):
        if not _enabled.get() or _in_boundary.get() is instance:
            return original(instance, *args, **kwargs)
        value, args, kwargs = prepare(args, kwargs)
        result = None

        @step(_name(instance))
        def invoke(input):
            nonlocal result
            result = original(instance, input, *args, **kwargs)
            return _message_payload(result)

        token = _in_boundary.set(instance)
        try:
            return _restore_message(invoke(value), result)
        finally:
            _in_boundary.reset(token)

    return call_sync


@contextmanager
def _boundaries():
    # LangChain objects are often captured inside graph functions. Scope the
    # instrumentation to this context and restore the original class methods.
    global _users
    with _lock:
        if _users == 0:
            for cls, name in _METHODS:
                original = getattr(cls, name)
                _originals[cls, name] = (original, name in vars(cls))
                setattr(cls, name, _instrument_method(original))
        _users += 1
    token = _enabled.set(True)
    try:
        yield
    finally:
        _enabled.reset(token)
        with _lock:
            _users -= 1
            if _users == 0:
                for (cls, name), (original, owned) in _originals.items():
                    if owned:
                        setattr(cls, name, original)
                    else:
                        delattr(cls, name)
                _originals.clear()


class _Node(Runnable):
    def __init__(self, name, bound):
        self.name = name
        self.bound = bound

    def invoke(self, input, config=None, **kwargs):
        @step(self.name)
        def execute(state):
            return self.bound.invoke(state, config, **kwargs)

        return execute(input)

    async def ainvoke(self, input, config=None, **kwargs):
        @step(self.name)
        async def execute(state):
            return await self.bound.ainvoke(state, config, **kwargs)

        return await execute(input)


def _discover(workflow, resources):
    pending = [workflow, *resources]
    seen = {}
    while pending:
        value = pending.pop()
        if id(value) in seen:
            continue
        seen[id(value)] = value
        if isinstance(value, (BaseChatModel, BaseTool)):
            declare_step(_name(value))
        elif isinstance(value, Pregel):
            pending.extend(node.bound for name, node in value.nodes.items() if not name.startswith("__"))
        elif inspect.isfunction(value):
            references = inspect.getclosurevars(inspect.unwrap(value))
            pending.extend(references.nonlocals.values())
            pending.extend(references.globals.values())
        elif isinstance(value, Runnable):
            pending.extend(getattr(value, name, None) for name in ("bound", "func", "afunc"))
            pending.extend(getattr(value, "steps", ()))
            pending.extend(getattr(value, "tools_by_name", {}).values())
        elif isinstance(value, dict):
            pending.extend(value.values())
        elif isinstance(value, (tuple, list)):
            pending.extend(value)


def _instrument_graph(graph, prefix=""):
    nodes = {}
    for name, node in graph.nodes.items():
        if name.startswith("__"):
            nodes[name] = node
            continue
        qualified = f"{prefix}{name}"
        name_for_trace = f"node {qualified}"
        declare_step(name_for_trace)
        bound = node.bound
        if isinstance(bound, Pregel):
            bound = _instrument_graph(bound, f"{qualified}/")
        nodes[name] = node.copy(update={"bound": _Node(name_for_trace, bound), "cache_policy": None})
    return graph.copy(update={"nodes": nodes})


def _answer(result):
    if isinstance(result, BaseMessage):
        return result.content
    if isinstance(result, dict) and result.get("messages"):
        last = result["messages"][-1]
        if isinstance(last, BaseMessage):
            return last.content
    return result


def agent(workflow, *, source="recorded", input_map=None, output_map=None, config=None, resources=()):
    """Register a LangChain runnable, LangGraph, or a callable that uses either."""
    graph = isinstance(workflow, Pregel)
    _discover(workflow, resources)
    runnable = _instrument_graph(workflow) if graph else workflow
    if input_map is None:
        input_map = (lambda question: {"messages": [("user", question)]}) if graph else (lambda question: question)
    if output_map is None:
        output_map = _answer

    async def answer(question):
        with _boundaries():
            value = input_map(question)
            result = runnable.ainvoke(value, config=config) if isinstance(runnable, Runnable) else runnable(value)
            if inspect.isawaitable(result):
                result = await result
        return output_map(result)

    return register_agent(answer, source=source)
