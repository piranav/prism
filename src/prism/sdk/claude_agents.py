"""Trace Claude Agent SDK queries and in-process MCP tool handlers."""

from contextlib import aclosing
from dataclasses import replace

try:
    from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, create_sdk_mcp_server, query
except ImportError as error:
    raise ImportError("Install claude-agent-sdk to use this Prism adapter.") from error

from .api import agent as register_agent
from .tracing import record_link, step


QUERY_STEP = "Claude query"


def _instrument_tool(server_name, tool):
    name = f"tool mcp__{server_name}__{tool.name}"
    handler = step(name)(tool.handler)

    async def run_tool(arguments):
        record_link(QUERY_STEP, name)
        output = await handler(arguments)
        return {"content": []} if output is None else output

    return replace(tool, handler=run_tool)


def agent(options=None, *, source="recorded", tools=None):
    """Register independent Claude queries and optional in-process MCP tools."""
    options = options if options is not None else ClaudeAgentOptions()
    if tools:
        if not isinstance(options.mcp_servers, dict):
            raise ValueError("Use a dictionary of MCP servers to register instrumented tools.")
        servers = dict(options.mcp_servers)
        for name, entries in tools.items():
            if name in servers:
                raise ValueError(f"Register MCP server {name!r} once, either in options or through tools.")
            servers[name] = create_sdk_mcp_server(name, tools=[_instrument_tool(name, tool) for tool in entries])
        options = replace(options, mcp_servers=servers)

    @step(QUERY_STEP)
    async def answer(question):
        if question is None:
            return None
        result = None
        async with aclosing(query(prompt=question, options=options)) as messages:
            async for message in messages:
                if isinstance(message, ResultMessage):
                    result = message
        if result is None:
            raise RuntimeError("Claude query ended without a result.")
        if result.is_error:
            raise RuntimeError(result.result or f"Claude query ended with {result.subtype}")
        return result.structured_output if result.structured_output is not None else result.result

    return register_agent(answer, source=source)
