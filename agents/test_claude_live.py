import json
import os
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import pytest

from prism.report import check
from prism.sdk.cli import main

from .claude_live import library_agent
from .claude_sdk_demo.fake_server import fake_claude, text_content


ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "agents" / "claude_live"
NO_ANSWER = {"type": "text", "text": "The library did not supply the fact."}
SEARCH_TOOL = "mcp__library__search_library"
READ_TOOL = "mcp__library__read_page"


def reply_to_library(body):
    """Read tool results from SDK messages. The fake model has no page facts."""
    topics = {question: topic for question, topic, _ in library_agent.CASES}
    user_content = [message["content"] for message in body["messages"] if message["role"] == "user"]
    blocks = [block for content in user_content for block in (content if isinstance(content, list) else [content])]
    results = [block for block in blocks if isinstance(block, dict) and block.get("type") == "tool_result"]
    if results:
        block = results[-1]
        text = text_content(block.get("content")).partition("<system-reminder>")[0].strip()
        if block.get("is_error") or not text:
            return NO_ANSWER, "end_turn"
        if block["tool_use_id"] == "toolu_search" and text in library_agent.INDEX.values():
            return {
                "type": "tool_use", "id": "toolu_read", "name": READ_TOOL, "input": {"page_id": text},
            }, "tool_use"
        if block["tool_use_id"] == "toolu_read":
            return {"type": "text", "text": text}, "end_turn"
        return NO_ANSWER, "end_turn"

    texts = (text_content(block).strip() for block in blocks)
    topic = next((topics[text] for text in texts if text in topics), None)
    if topic is None:
        return NO_ANSWER, "end_turn"
    return {"type": "tool_use", "id": "toolu_search", "name": SEARCH_TOOL, "input": {"topic": topic}}, "tool_use"


@pytest.mark.parametrize("key", ["fixture-key-must-not-be-printed", ""])
def test_live_entry_points_refuse_an_api_key_before_launching_claude(tmp_path, monkeypatch, capsys, key):
    monkeypatch.setenv("ANTHROPIC_API_KEY", key)

    def unexpected_auth(*args, **kwargs):
        pytest.fail("The experiment tried to launch Claude with an API key set.")

    monkeypatch.setattr(subprocess, "run", unexpected_auth)
    config = EXAMPLE / "prism_checks.py"
    assert main(["run", str(config), "--yes", "--out", str(tmp_path / "out")]) == 1
    result = capsys.readouterr()
    assert "ANTHROPIC_API_KEY is set" in result.err and "would be billed to that key" in result.err
    assert "fixture-key-must-not-be-printed" not in result.out + result.err
    assert not (tmp_path / "out").exists()

    environment = {**os.environ, "ANTHROPIC_API_KEY": key}
    monkeypatch.undo()
    result = subprocess.run([
        sys.executable, "-I", "-c",
        "import runpy, sys; sys.path[:0] = sys.argv[1:3]; runpy.run_path(sys.argv[3], run_name='__main__')",
        str(ROOT / "src"), str(EXAMPLE), str(EXAMPLE / "healthy.py"),
    ], env=environment, cwd=tmp_path, text=True, capture_output=True, timeout=15)
    assert result.returncode == 1
    assert "ANTHROPIC_API_KEY is set" in result.stderr
    assert "fixture-key-must-not-be-printed" not in result.stdout + result.stderr


@pytest.mark.parametrize(("method", "accepted"), [("claude.ai", True), ("api_key", False), ("none", False)])
def test_subscription_preflight_requires_saved_claude_ai_signin(monkeypatch, method, accepted):
    monkeypatch.setattr(library_agent.os, "environ", {})
    monkeypatch.setattr(library_agent.shutil, "which", lambda name: "/fixture/claude")

    def auth_status(args, **kwargs):
        assert args == ["/fixture/claude", "auth", "status"]
        assert kwargs["capture_output"]
        return subprocess.CompletedProcess(args, 0, stdout=json.dumps({
            "loggedIn": method != "none", "authMethod": method,
        }), stderr="")

    monkeypatch.setattr(subprocess, "run", auth_status)
    if accepted:
        assert library_agent.signed_in_cli() == "/fixture/claude"
    else:
        with pytest.raises(ValueError, match="not verified as signed in to claude.ai"):
            library_agent.signed_in_cli()


def test_healthy_and_full_library_experiments_use_both_tools_offline(tmp_path):
    try:
        version("claude-agent-sdk")
    except PackageNotFoundError:
        pytest.skip("Install claude-agent-sdk to exercise the loopback example.")

    config = tmp_path / "offline_checks.py"
    config.write_text("from library_agent import register\nregister(source='simulated')\n", encoding="utf-8")
    setup = "import sys; sys.path[:0] = sys.argv[1:3]; "
    command = [sys.executable, "-I", "-c"]
    paths = [str(ROOT / "src"), str(EXAMPLE)]

    with fake_claude(tmp_path / "claude-config", respond=reply_to_library) as (server, environment):
        healthy = subprocess.run([
            *command, setup + "from healthy import main; raise SystemExit(main(source='simulated'))", *paths,
        ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=80)
        assert healthy.returncode == 0, healthy.stdout + healthy.stderr
        assert "4/4 healthy simulated runs passed all tests and checks." in healthy.stdout
        for signal in ("has_expected_fact", "search_found_right_page", "read_page_returned_right_text"):
            assert healthy.stdout.count(f"PASS {signal}") == 4
        healthy_requests = server.requests.copy()

        full = subprocess.run([
            *command, setup + "from prism.sdk.cli import main; raise SystemExit(main(sys.argv[3:]))",
            *paths, "run", str(config), "--yes", "--max-runs", "72",
        ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=150)

    assert len(healthy_requests) == 12
    assert {request["model"] for request in server.requests} == {"claude-haiku-5-5"}
    assert all(
        {tool["name"] for tool in request.get("tools", []) if not tool.get("defer_loading")}
        == {SEARCH_TOOL, READ_TOOL}
        for request in server.requests
    )
    assert full.returncode == 0, full.stdout + full.stderr
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text(encoding="utf-8"))
    check(data)
    assert data["source"] == "simulated"
    assert len(data["runs"]) == 72
    assert {signal["id"] for signal in data["signals"]} == {
        "has_expected_fact", "search_found_right_page", "read_page_returned_right_text",
    }
    assert {item["component"] for item in data["conditions"][1:]} == {
        library_agent.SEARCH_STEP, library_agent.READ_STEP,
    }
    for row in data["runs"]:
        if row["condition"] == "healthy":
            assert not any(row["fired"].values())
            assert [entry["component"] for entry in row["trace"]] == [
                "Claude query", library_agent.SEARCH_STEP, library_agent.READ_STEP,
            ]
