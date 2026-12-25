import json
import os
import subprocess
import sys
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "email_assistant"


def test_pinned_email_assistant_and_both_upstream_tests_offline(tmp_path):
    for package in ("langchain", "langgraph", "python-dotenv", "html2text", "langsmith"):
        try:
            version(package)
        except PackageNotFoundError:
            pytest.skip("Run examples/email_assistant/setup.sh to install the optional example dependencies.")
    if not (EXAMPLE / "_upstream" / "tests" / "test_response.py").exists():
        pytest.skip("Run examples/email_assistant/setup.sh to fetch the pinned example source.")

    (tmp_path / "offline_email.py").write_text('''
import json
import os
import socket
from pathlib import Path

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import RunnableLambda

from harness import register

def no_network(*args, **kwargs):
    raise AssertionError("The offline email example attempted a network connection.")

socket.socket.connect = no_network
socket.socket.create_connection = no_network

class FakeModel(BaseChatModel):
    @property
    def _llm_type(self):
        return "simulated email model"

    def with_structured_output(self, schema):
        return self | RunnableLambda(lambda message: schema.model_validate_json(message.content))

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        if self.name == "email triage":
            message = AIMessage(content=json.dumps({"classification": "respond", "reasoning": "Fixture"}))
        elif self.name == "email grader":
            assert os.environ["LANGSMITH_TRACING"] == "false"
            from email_assistant.eval.prompts import RESPONSE_CRITERIA_SYSTEM_PROMPT
            assert messages[0].content == RESPONSE_CRITERIA_SYSTEM_PROMPT
            criteria, _, transcript = messages[-1].content.partition("Assistant's response:")
            assert "Response criteria:" in criteria
            with Path("grader-inputs.jsonl").open("a") as log:
                log.write(json.dumps({"criteria": criteria, "transcript": transcript}) + "\\n")
            grade = all(prefix in transcript for prefix in ("Available times on ", "Meeting '", "Email sent to "))
            message = AIMessage(content=json.dumps({"grade": grade, "justification": "Fixture"}))
        else:
            num = sum(message.type == "tool" for message in messages)
            subject = "Tax planning" if "tax season" in str(messages[1].content).lower() else "Joint presentation"
            day = "2026-12-29" if subject == "Tax planning" else "2026-12-31"
            calls = (
                ("check_calendar_availability", {"day": day}),
                ("schedule_meeting", {"attendees": ["fixture@example.invalid"], "subject": subject,
                                       "duration_minutes": 45 if subject == "Tax planning" else 60,
                                       "preferred_day": day + "T14:00:00", "start_time": 14}),
                ("write_email", {"to": "fixture@example.invalid", "subject": subject,
                                 "content": "Meeting scheduled."}),
                ("Done", {"done": True}),
            )
            name, args = calls[min(num, len(calls) - 1)]
            message = AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": f"tool-{num}"}])
        return ChatResult(generations=[ChatGeneration(message=message)])

def fake_factory(model, *, effort, **settings):
    assert model == "gpt-6-luna"
    assert effort == os.environ.get("EXPECTED_EFFORT", "none")
    return FakeModel(**settings)

def configure(*, effort):
    register(effort=effort, source="simulated", model_factory=fake_factory)
''', encoding="utf-8")
    config = tmp_path / "prism_checks.py"
    config.write_text(
        "import harness, runpy\nfrom offline_email import configure\nharness.register = configure\n"
        f"runpy.run_path({str(EXAMPLE / 'prism_checks.py')!r})\n", encoding="utf-8",
    )
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "LANGSMITH_API_KEY", "LANGCHAIN_API_KEY")}
    environment.update(LANGSMITH_TRACING="true", LANGCHAIN_TRACING_V2="true", PRISM_EMAIL_EFFORT="none")
    paths = [str(ROOT / "src"), str(EXAMPLE), str(tmp_path)]
    bootstrap = "import sys; sys.path[:0] = sys.argv[1:4]; "
    healthy = subprocess.run([
        sys.executable, "-I", "-c",
        bootstrap + "from offline_email import configure; import healthy; raise SystemExit(healthy.main(sys.argv[4:], configure=configure))",
        *paths,
    ], cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=30)
    assert healthy.returncode == 0, healthy.stdout + healthy.stderr
    assert "4/4 healthy simulated runs passed all tests and checks." in healthy.stdout
    assert "360 agent runs and 4680 model calls" in healthy.stdout
    assert sum(line.endswith("0/2") for line in healthy.stdout.splitlines()) == 10
    for case in ("email_input_4", "email_input_15"):
        assert sum(line.startswith("Run ") and line.endswith(case)
                   for line in healthy.stdout.splitlines()) == 2
    grades = [json.loads(line) for line in (tmp_path / "grader-inputs.jsonl").read_text().splitlines()]
    assert len(grades) == 4
    assert sum("45-minute" in grade["criteria"] and "Tax planning" in grade["transcript"] for grade in grades) == 2
    assert sum("60-minute" in grade["criteria"] and "Joint presentation" in grade["transcript"] for grade in grades) == 2

    low = subprocess.run([
        sys.executable, "-I", "-c",
        bootstrap + "from offline_email import configure; import healthy; raise SystemExit(healthy.main(sys.argv[4:], configure=configure))",
        *paths, "--runs", "3", "--effort", "low",
    ], cwd=tmp_path, env={**environment, "EXPECTED_EFFORT": "low"}, capture_output=True, text=True, timeout=30)
    assert low.returncode == 0, low.stdout + low.stderr
    assert "6/6 healthy simulated runs passed all tests and checks." in low.stdout
    assert sum(line.endswith("0/3") for line in low.stdout.splitlines()) == 10

    full = subprocess.run([
        sys.executable, "-I", "-c", bootstrap + "from prism.sdk.cli import main; raise SystemExit(main(sys.argv[4:]))",
        *paths, "run", str(config), "--yes", "--repeats", "1", "--max-runs", "180",
    ], cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=300)
    assert full.returncode == 0, full.stdout + full.stderr
    data = json.loads((tmp_path / ".prism" / "runs.json").read_text())
    assert data["source"] == "simulated"
    assert {signal["id"] for signal in data["signals"]} == {
        "expected_tool_calls", "response_criteria", "calendar_returned_availability",
        "calendar_returned_confirmation", "email_returned_confirmation",
    }
    for tool, signal in (
        ("check_calendar_availability", "calendar_returned_availability"),
        ("schedule_meeting", "calendar_returned_confirmation"),
        ("write_email", "email_returned_confirmation"),
    ):
        missing = [row for row in data["runs"] if row["condition"] == f"builtin:tool {tool}:empty"]
        assert len(missing) == 4 and all(row["fired"][signal] for row in missing)

    checkpoint = (tmp_path / ".prism" / "checkpoint.jsonl").read_text().splitlines()
    assert json.loads(checkpoint[0])["settings"]["experiment_settings"]["email_effort"] == "none"
    mismatch = subprocess.run([
        sys.executable, "-I", "-c", bootstrap + "from prism.sdk.cli import main; raise SystemExit(main(sys.argv[4:]))",
        *paths, "run", str(config), "--yes", "--repeats", "1", "--max-runs", "180", "--resume",
    ], cwd=tmp_path, env={**environment, "PRISM_EMAIL_EFFORT": "low", "EXPECTED_EFFORT": "low"},
        capture_output=True, text=True, timeout=30)
    assert mismatch.returncode == 1
    assert "checkpoint settings changed" in mismatch.stderr
    assert (tmp_path / ".prism" / "checkpoint.jsonl").read_text().splitlines() == checkpoint
