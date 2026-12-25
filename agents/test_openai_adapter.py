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
