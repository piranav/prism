"""Claude Agent SDK fixture for the offline loopback server."""

import os
from urllib.parse import urlsplit

import prism
from claude_agent_sdk import ClaudeAgentOptions, tool

from prism.sdk.claude_agents import agent


endpoint = urlsplit(os.environ.get("ANTHROPIC_BASE_URL", ""))
if endpoint.scheme != "http" or endpoint.hostname not in ("127.0.0.1", "::1") or not endpoint.port:
    raise ValueError("This fixture needs ANTHROPIC_BASE_URL set to its loopback test server.")


@tool("lookup", "Find a library fact for the requested topic.", {"topic": str})
async def lookup(args):
    facts = {"hours": "9 a.m.", "rooms": "4 study rooms"}
    return {"content": [{"type": "text", "text": facts[args["topic"]]}]}


options = ClaudeAgentOptions(
    system_prompt="Find facts using the library lookup tool.",
    model="claude-haiku-4-5-20251001",
    tools=[],
    allowed_tools=["mcp__library__lookup"],
    setting_sources=[],
    max_turns=3,
    extra_args={"no-session-persistence": None},
)
agent(options, source="simulated", tools={"library": [lookup]})
prism.case("hours", expected={"answer": "9 a.m."})
prism.case("rooms", expected={"answer": "4 study rooms"})


@prism.test
def has_expected_answer(run):
    assert run.expected["answer"] in run.output


@prism.check(step="tool mcp__library__lookup")
def lookup_returned_data(run):
    assert run.step("tool mcp__library__lookup").output
