"""Instrument non-streamed OpenAI Agents SDK runs without editing the agents."""

from dataclasses import replace

try:
    from agents import Agent, FunctionTool, Model, RunConfig, RunHooks, Runner, Usage, handoff
    from agents.items import ModelResponse, TResponseOutputItem
    from pydantic import TypeAdapter
except ImportError as error:
    raise ImportError("Install openai-agents in the experiment environment to use this adapter.") from error

from .api import agent as register_agent
from .api import declare_step
from .tracing import record_link, step


_output_items = TypeAdapter(list[TResponseOutputItem])


def _handoff_name(source, target):
    return f"handoff {source} -> {target}"


class _Turns(RunHooks):
    def __init__(self):
        self.pending = {}

    async def on_handoff(self, context, from_agent, to_agent):
        name = _handoff_name(from_agent.name, to_agent.name)
        self.pending[to_agent.name] = name
        record_link(from_agent.name, name)
        record_link(name, to_agent.name)

    def model_input(self, name, model_input):
        incoming = self.pending.pop(name, None)
        if incoming is None:
            return model_input

        @step(incoming)
        def deliver(messages):
            return messages

        messages = deliver(model_input)
        return [] if messages is None else messages


class _TracedModel(Model):
    def __init__(self, name, model, turns):
        self.name = name
        self.model = model
        self.turns = turns

    async def get_response(self, *, input, **options):
        model_input = self.turns.model_input(self.name, input)
        response = None

        @step(self.name)
        async def respond(messages):
            nonlocal response
            response = await self.model.get_response(input=[] if messages is None else messages, **options)
            return _output_items.dump_python(response.output, mode="json")

        items = await respond(model_input)
        if response is not None:
            if items == _output_items.dump_python(response.output, mode="json"):
                return response
            return replace(response, output=_output_items.validate_python(items or []))
        return ModelResponse(output=_output_items.validate_python(items or []), usage=Usage(), response_id=None)

    def stream_response(self, *args, **kwargs):
        return self.model.stream_response(*args, **kwargs)

    def get_default_model_settings(self):
        return self.model.get_default_model_settings()

    def get_retry_advice(self, request):
        return self.model.get_retry_advice(request)

    def get_live_input_mode(self):
        return self.model.get_live_input_mode()

    def _reports_dispatch(self, *, stream):
        return self.model._reports_dispatch(stream=stream)

    def _get_request_settings(self, *args, **kwargs):
        return self.model._get_request_settings(*args, **kwargs)

    async def _cleanup_on_run_end(self, owner):
        await self.model._cleanup_on_run_end(owner)


def _declare_graph(roots):
    pending = list(roots)
    seen = set()
    while pending:
        current = pending.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        declare_step(current.name)
        for tool in current.tools:
            if isinstance(tool, FunctionTool):
                declare_step(f"tool {tool.name}")
        for target in current.handoffs:
            target_name = target.name if isinstance(target, Agent) else target.agent_name
            declare_step(_handoff_name(current.name, target_name))
            declare_step(target_name)
            if isinstance(target, Agent):
                pending.append(target)


def _wrap_tool(tool):
    if not isinstance(tool, FunctionTool):
        return tool

    async def invoke(context, arguments):
        @step(f"tool {tool.name}")
        async def call(arguments):
            return await tool.on_invoke_tool(context, arguments)

        return await call(arguments)

    return replace(tool, on_invoke_tool=invoke)


def _clone_graph(starting_agent, config, turns):
    clones = {}

    def clone(original):
        if id(original) in clones:
            return clones[id(original)]
        selection = config.model if config.model is not None else original.model
        model = selection if isinstance(selection, Model) else config.model_provider.get_model(selection)
        model_settings = original.model_settings
        if not isinstance(selection, Model):
            defaults = model.get_default_model_settings()
            if defaults is not None:
                model_settings = defaults.resolve(model_settings)
        copy = original.clone(model=_TracedModel(original.name, model, turns),
                              model_settings=model_settings, handoffs=[],
                              tools=[_wrap_tool(tool) for tool in original.tools])
        clones[id(original)] = copy
        copy.handoffs.extend(wrap_transfer(transfer) for transfer in original.handoffs)
        return copy

    def wrap_transfer(transfer):
        original = handoff(transfer) if isinstance(transfer, Agent) else transfer

        async def invoke(context, arguments):
            target = await original.on_invoke_handoff(context, arguments)
            return clone(target)

        return replace(original, on_invoke_handoff=invoke)

    return clone(starting_agent)


def agent(starting_agent, *, source="recorded", run_config=None, context=None, additional_agents=()):
    """Register an OpenAI Agents SDK agent for a Prism experiment in one call."""
    _declare_graph((starting_agent, *additional_agents))
    config = run_config if run_config is not None else RunConfig()

    async def answer(question):
        turns = _Turns()
        clone = _clone_graph(starting_agent, config, turns)
        settings = replace(config, model=None, tracing_disabled=config.tracing_disabled or source == "simulated")
        result = await Runner.run(clone, question, context=context, hooks=turns, run_config=settings)
        return result.final_output

    return register_agent(answer, source=source)
