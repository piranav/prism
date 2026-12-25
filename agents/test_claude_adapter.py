import json
import os
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from threading import Thread

import pytest

from prism.report import check

from .claude_sdk_demo.fake_server import FakeClaude


def test_claude_sdk_uses_only_the_fake_messages_endpoint(tmp_path):
    try:
        version("claude-agent-sdk")
    except PackageNotFoundError:
        pytest.skip("Install claude-agent-sdk to exercise its optional Prism adapter.")

    root = Path(__file__).resolve().parents[1]
    example = root / "agents" / "claude_sdk_demo" / "prism_checks.py"
    with FakeClaude() as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f"http://127.0.0.1:{server.server_port}"
        environment = {
            "PATH": os.environ["PATH"],
            "ANTHROPIC_BASE_URL": url,
            "ANTHROPIC_AUTH_TOKEN": "fixture-token",
            "CLAUDE_CONFIG_DIR": str(tmp_path / "claude-config"),
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            "DISABLE_NON_ESSENTIAL_MODEL_CALLS": "1",
            "DISABLE_TELEMETRY": "1",
            "DISABLE_ERROR_REPORTING": "1",
            "DISABLE_AUTOUPDATER": "1",
            "HTTP_PROXY": url,
            "HTTPS_PROXY": url,
            "ALL_PROXY": url,
            "NO_PROXY": "127.0.0.1,localhost",
        }
        program = """
import sys

sys.path.insert(0, sys.argv[1])
from prism.sdk.cli import main
raise SystemExit(main(sys.argv[2:]))
"""
        try:
            result = subprocess.run([
                sys.executable, "-I", "-c", program, str(root / "src"),
                "run", str(example), "--yes", "--repeats", "1", "--max-runs", "20",
            ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=150)
        finally:
            server.shutdown()
            thread.join()

    assert result.returncode == 0, result.stdout + result.stderr
    assert server.requests
    assert all(all(message["role"] in ("user", "assistant") for message in request["messages"])
               for request in server.requests)
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text(encoding="utf-8"))
    check(data)
    assert data["source"] == "simulated"
    assert len(data["runs"]) == 20
    tool = "tool mcp__library__lookup"
    assert set(data["system"]["components"]) == {"Claude query", tool}
    assert ["Claude query", tool] in data["system"]["links"]
    assert ["Claude query", tool] in data["system"]["contains"]
    assert "Skipped faults for 'Claude query' because it is the registered agent" in result.stdout
    assert {row["output"] for row in data["runs"] if row["condition"] == "healthy"} == {"9 a.m.", "4 study rooms"}
    assert {condition["component"] for condition in data["conditions"][1:]} == {tool}
    for kind in ("empty", "error", "input_lost", "stale"):
        rows = [row for row in data["runs"] if row["condition"] == f"builtin:{tool}:{kind}"]
        assert len(rows) == 4
        assert all(row["fired"]["has_expected_answer"] for row in rows)
