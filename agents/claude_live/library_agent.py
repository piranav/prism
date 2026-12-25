"""A read-only Claude Agent SDK experiment for a signed-in Claude plan."""

import json
import os
import shutil
import subprocess
from urllib.parse import urlsplit

import prism


MODEL = "claude-haiku-5-5"
SEARCH_STEP = "tool mcp__library__search_library"
READ_STEP = "tool mcp__library__read_page"

INDEX = {
    "vellumfen lamp": "vl-29c",
    "nacrewick clock": "nc-73b",
}
PAGES = {
    "vl-29c": "The Vellumfen lamp uses seven glass turnips for fuel.",
    "nc-73b": "The Nacrewick clock is wound with a velvet compass with three needles.",
}
CASES = (
    ("What fuel does the Vellumfen lamp use?", "vellumfen lamp", "seven glass turnips"),
    ("What winds the Nacrewick clock?", "nacrewick clock", "a velvet compass with three needles"),
)


def reject_api_key():
    if "ANTHROPIC_API_KEY" in os.environ:
        raise ValueError("ANTHROPIC_API_KEY is set. The run would be billed to that key. "
                         "Unset it and sign in with your Claude plan.")


def signed_in_cli():
    """Verify the credential mode without sending a prompt or printing status data."""
    overrides = [
        name for name in (
            "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
            "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
        ) if os.environ.get(name)
    ]
    if overrides:
        raise ValueError(f"Unset these Claude authentication or endpoint overrides first: {', '.join(overrides)}.")
    cli = shutil.which("claude")
    if cli is None:
        raise ValueError("Install Claude Code and run claude auth login to sign in with your Claude plan.")
    try:
        result = subprocess.run([cli, "auth", "status"], check=True, capture_output=True, text=True, timeout=10)
        status = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        status = None
    if not isinstance(status, dict) or (
        status.get("loggedIn") is not True or status.get("authMethod") != "claude.ai"
    ):
        raise ValueError("Claude Code is not verified as signed in to claude.ai. "
                         "Run claude auth login and choose your Claude plan.")
    return cli


def verify_offline_endpoint():
    try:
        endpoint = urlsplit(os.environ.get("ANTHROPIC_BASE_URL", ""))
        if (
            endpoint.scheme == "http"
            and endpoint.hostname in ("127.0.0.1", "::1")
            and endpoint.port
            and endpoint.username is None
        ):
            return
    except ValueError:
        pass
    raise ValueError("The simulated run requires a loopback ANTHROPIC_BASE_URL.")


def text_result(text):
    return {"content": [{"type": "text", "text": text}]}


def register(*, source="recorded"):
    reject_api_key()
    if source == "simulated":
        verify_offline_endpoint()
        cli = None
    elif source == "recorded":
        cli = signed_in_cli()
    else:
        raise ValueError("Choose a recorded run or a simulated loopback test.")

    from claude_agent_sdk import ClaudeAgentOptions, tool

    from prism.sdk.claude_agents import agent

    @tool("search_library", "Find a fictional library page ID by item name.", {"topic": str})
    async def search_library(args):
        topic = args["topic"].strip().casefold()
        return text_result(INDEX[topic])

    @tool("read_page", "Read the fictional library page with this ID.", {"page_id": str})
    async def read_page(args):
        return text_result(PAGES[args["page_id"]])

    options = ClaudeAgentOptions(
        cli_path=cli,
        model=MODEL,
        max_turns=8,
        tools=[],
        setting_sources=[],
        strict_mcp_config=True,
        env={"ENABLE_TOOL_SEARCH": "false"},
        allowed_tools=["mcp__library__search_library", "mcp__library__read_page"],
        system_prompt=(
            "Answer from the fictional library only. First call search_library using the named item "
            "as the topic, with no question wording. Then call read_page with the exact page ID "
            "from search_library. Copy the requested fact phrase verbatim from the page into "
            "your short final answer. If a tool fails or returns nothing, retry that tool up to twice. "
            "If the tools still do not give you the fact, say it is unavailable."
        ),
        extra_args={"no-session-persistence": None},
    )
    agent(options, source=source, tools={"library": [search_library, read_page]})
    for question, topic, fact in CASES:
        page_id = INDEX[topic]
        prism.case(question, expected={"fact": fact, "page_id": page_id, "page_text": PAGES[page_id]})

    @prism.test
    def has_expected_fact(run):
        assert run.expected["fact"].casefold() in (run.output or "").casefold(), "The answer omitted the expected fact."

    @prism.check(step=SEARCH_STEP)
    def search_found_right_page(run):
        assert run.step(SEARCH_STEP).output == text_result(run.expected["page_id"]), "Search returned the wrong page ID."

    @prism.check(step=READ_STEP)
    def read_page_returned_right_text(run):
        assert run.step(READ_STEP).output == text_result(run.expected["page_text"]), "The page text did not match."
