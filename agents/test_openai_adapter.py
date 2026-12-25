import json
import os
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import pytest

from prism.report import check


def test_openai_adapter_exercises_handoff_faults_with_the_fake_model(tmp_path):
    try:
        version("openai-agents")
    except PackageNotFoundError:
        pytest.skip("Install openai-agents to exercise its optional Prism adapter.")

    root = Path(__file__).resolve().parents[1]
    example = root / "agents" / "openai_sdk_demo" / "prism_checks.py"
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY")}
    program = """
import socket
import sys

sys.path.insert(0, sys.argv[1])

def no_network(*args, **kwargs):
    raise AssertionError("The fake-model experiment attempted a network connection.")

socket.socket.connect = no_network
socket.create_connection = no_network
from prism.sdk.cli import main
raise SystemExit(main(sys.argv[2:]))
"""
    result = subprocess.run([
        sys.executable, "-I", "-c", program, str(root / "src"),
        "run", str(example), "--yes", "--repeats", "1", "--max-runs", "52",
    ], cwd=tmp_path, env=environment, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text(encoding="utf-8"))
    check(data)
    assert data["source"] == "simulated"
    handoff_name = "handoff Planner -> Researcher"
    assert ["Planner", handoff_name] in data["system"]["links"]
    assert [handoff_name, "Researcher"] in data["system"]["links"]
    for kind in ("empty", "error", "input_lost", "stale"):
        rows = [run for run in data["runs"] if run["condition"] == f"builtin:{handoff_name}:{kind}"]
        assert len(rows) == 4
        assert all(run["fired"]["handoff_kept_the_question"] for run in rows)
        assert all(run["fired"]["has_expected_answer"] for run in rows)
    assert len([row for row in data["runs"] if row["condition"] == "healthy"]) == 4


def test_openai_function_tools_are_breakable_without_network(tmp_path):
    pytest.importorskip("openai")
    try:
        version("openai-agents")
    except PackageNotFoundError:
        pytest.skip("Install openai-agents to exercise its optional Prism adapter.")

    root = Path(__file__).resolve().parents[1]
    config = tmp_path / "checks.py"
    config.write_text('''
import json
import socket

from agents import Agent, Model, Usage, function_tool
from agents.items import ModelResponse
from openai.types.responses import ResponseFunctionToolCall, ResponseOutputMessage, ResponseOutputText

import prism
from prism.sdk.openai_agents import agent

def no_network(*args, **kwargs):
    raise AssertionError("Network access is disabled")

socket.socket.connect = no_network
socket.create_connection = no_network

@function_tool
def lookup(topic: str) -> str:
    """Look up the library fact."""
    return {"hours": "9 a.m.", "rooms": "4 study rooms"}[topic]

class LibraryModel(Model):
    async def get_response(self, *, input, **options):
        topic = next((item["content"] for item in input if item.get("role") == "user"), None)
        outputs = [item["output"] for item in input if item.get("type") == "function_call_output"]
        if topic and not outputs:
            item = ResponseFunctionToolCall(
                arguments=json.dumps({"topic": topic}), call_id="lookup",
                name="lookup", type="function_call",
            )
        else:
            result = outputs[-1] if outputs else ""
            item = ResponseOutputMessage(
                id="reply", role="assistant", type="message", status="completed",
                content=[ResponseOutputText(type="output_text", text=str(result), annotations=[])],
            )
        return ModelResponse(output=[item], usage=Usage(), response_id=None)

    async def stream_response(self, *args, **kwargs):
        raise NotImplementedError
        yield

agent(Agent(name="library model", model=LibraryModel(), tools=[lookup]), source="simulated")
prism.case("hours", expected={"fact": "9 a.m."})
prism.case("rooms", expected={"fact": "4 study rooms"})

@prism.test
def answered(run):
    assert run.expected["fact"] in run.output
''', encoding="utf-8")
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY")}
    result = subprocess.run([
        sys.executable, "-I", "-c",
        "import sys; sys.path.insert(0, sys.argv[1]); from prism.sdk.cli import main; raise SystemExit(main(sys.argv[2:]))",
        str(root / "src"), "run", str(config), "--yes", "--repeats", "1", "--max-runs", "36",
    ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=90)
    assert result.returncode == 0, result.stdout + result.stderr
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text())
    healthy = [row for row in data["runs"] if row["condition"] == "healthy"]
    assert all(any(entry["component"] == "tool lookup" for entry in row["trace"]) for row in healthy)
    for kind in ("empty", "error", "input_lost", "stale"):
        broken = [row for row in data["runs"] if row["condition"] == f"builtin:tool lookup:{kind}"]
        assert len(broken) == 4
        assert all(row.get("applied", True) and row["fired"]["answered"] for row in broken)
