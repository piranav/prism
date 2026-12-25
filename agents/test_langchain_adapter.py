import json
import os
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import pytest

from prism.report import check


def test_langchain_graph_models_nodes_and_tools_are_faultable_offline(tmp_path):
    try:
        version("langgraph")
        version("langchain-core")
    except PackageNotFoundError:
        pytest.skip("Install langgraph and langchain-core to exercise the optional adapter.")

    root = Path(__file__).resolve().parents[1]
    example = root / "agents" / "langchain_demo" / "prism_checks.py"
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "LANGSMITH_API_KEY", "LANGCHAIN_API_KEY")}
    environment.update(LANGSMITH_TRACING="false", LANGCHAIN_TRACING_V2="false")
    program = """
import socket
import sys

sys.path.insert(0, sys.argv[1])

def no_network(*args, **kwargs):
    raise AssertionError("The LangGraph fixture attempted a network connection.")

socket.socket.connect = no_network
socket.create_connection = no_network
from prism.sdk.cli import main
raise SystemExit(main(sys.argv[2:]))
"""
    result = subprocess.run([
        sys.executable, "-I", "-c", program, str(root / "src"),
        "run", str(example), "--yes", "--repeats", "1", "--max-runs", "68",
    ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text(encoding="utf-8"))
    check(data)
    steps = {"node research", "node write", "model library reply", "tool lookup_fact"}
    assert set(data["system"]["components"]) == steps
    assert len(data["runs"]) == 68
    assert data["source"] == "simulated"
    for name in steps:
        for kind in ("empty", "error", "input_lost", "stale"):
            rows = [row for row in data["runs"] if row["condition"] == f"builtin:{name}:{kind}"]
            assert len(rows) == 4
            assert all(row["fired"]["has_expected_answer"] for row in rows)
