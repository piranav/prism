import asyncio
import json
from pathlib import Path

import pytest

from prism import sdk
from prism.report import check as check_contract
from prism.sdk.api import Case, Fault, registration
from prism.sdk.cli import main
from prism.sdk.runner import capture


QUICKSTART = Path(__file__).with_name("quickstart") / "prism_checks.py"


def test_step_preserves_normal_execution_and_isolates_parallel_async_runs():
    async def scenario():
        both_started = asyncio.Event()
        started = []

        @sdk.step("lookup")
        async def lookup(topic):
            started.append(topic)
            if len(started) == 2:
                both_started.set()
            await both_started.wait()
            return topic.upper()

        async def answer(topic):
            return await lookup(topic)

        left, right = await asyncio.gather(
            capture(answer, Case("hours", {"answer": "HOURS"})),
            capture(answer, Case("rooms", {"answer": "ROOMS"})),
        )
        assert [entry.output for entry in left.trace] == ["HOURS"]
        assert [entry.output for entry in right.trace] == ["ROOMS"]
        assert left.step("lookup").input == {"topic": "hours"}
        assert right.step("lookup").input == {"topic": "rooms"}
        assert await lookup("outside") == "OUTSIDE"

    asyncio.run(scenario())


def test_fault_metadata_does_not_reach_the_agent_or_tests(tmp_path):
    source = tmp_path / "checks.py"
    source.write_text(
        '''
from prism import sdk

@sdk.step("lookup")
def lookup(query):
    return query

def answer(query):
    return lookup(query)

sdk.agent(answer, source="simulated")
sdk.case("hours")
sdk.case("rooms")

@sdk.test
def echoes(run):
    assert not hasattr(run, "condition")
    assert not hasattr(run, "fault")
    assert run.input in ("hours", "rooms")
    assert run.output == run.input, "The input changed on its way to the answer."

@sdk.fault(step="lookup", cause="Use a local placeholder.", fix="Restore the lookup.")
def placeholder(original, *args, **kwargs):
    return "placeholder"
''', encoding="utf-8",
    )
    out = tmp_path / "out"
    assert main(["run", str(source), "--yes", "--repeats", "1", "--out", str(out)]) == 0
    data = json.loads((out / "runs.json").read_text())
    check_contract(data)
    runs = data["runs"]
    assert any(row["output"] == "RuntimeError: The step failed." for row in runs)
    assert any(row["output"] == "placeholder" for row in runs)
    assert all("custom:placeholder" not in row["output"] for row in runs)
    assert {row["evidence"]["echoes"] for row in runs if row["fired"]["echoes"]} == {
        "The input changed on its way to the answer."
    }
    stale = [row for row in runs if row["condition"] == "builtin:lookup:stale"]
    assert len(stale) == 4
    assert all(row["output"] != row["input"] and row["fired"]["echoes"] for row in stale)
    fault = next(entry for entry in data["conditions"] if entry["id"] == "custom:placeholder")
    assert fault["cause"] == "Use a local placeholder."
    assert fault["fix"] == "Restore the lookup."
    assert (out / "advice.json").is_file()
    assert (out / "report.json").is_file()


@pytest.mark.parametrize(("error", "message"), [
    ("AssertionError('wrong facts')", "Healthy run 1 failed check_answer."),
    ("ValueError('bad test')", "Bug in test check_answer. ValueError: bad test"),
])
def test_stops_when_a_healthy_test_fails_or_is_broken(tmp_path, capsys, error, message):
    source = tmp_path / "checks.py"
    calls = tmp_path / "calls"
    source.write_text(
        f'''
from pathlib import Path
from prism import sdk

@sdk.step("lookup")
def lookup(query):
    with Path({str(calls)!r}).open("a") as file:
        file.write("call\x5cn")
    return "a real reply"

sdk.agent(lookup, source="simulated")
sdk.case("hours")

@sdk.test
def check_answer(run):
    raise {error}
''', encoding="utf-8",
    )
    out = tmp_path / "out"
    assert main(["run", str(source), "--yes", "--out", str(out)]) == 1
    captured = capsys.readouterr()
    assert message in captured.err
    if error.startswith("AssertionError"):
        assert "Output: a real reply" in captured.err
    assert calls.read_text().splitlines() == ["call"]
    assert not out.exists()


def test_max_runs_blocks_healthy_or_fault_batch_before_exceeding_cap(tmp_path, capsys):
    out = tmp_path / "out"
    command = ["run", str(QUICKSTART), "--yes", "--out", str(out), "--max-runs"]
    assert main([*command, "7"]) == 1
    assert "The plan needs 8 agent runs. --max-runs allows 7." in capsys.readouterr().err
    assert main([*command, "8"]) == 1
    captured = capsys.readouterr()
    assert "Planned agent runs with faults: 32 (40 total, limit 8)" in captured.out
    assert "The plan needs 40 agent runs. --max-runs allows 8." in captured.err
    assert not out.exists()
    assert main([*command, "40"]) == 0
    assert len(json.loads((out / "runs.json").read_text())["runs"]) == 40


def test_rejected_confirmation_stops_before_running_agent(tmp_path, monkeypatch, capsys):
    def reject(question):
        assert "agent runs" in question
        return "no"

    monkeypatch.setattr("builtins.input", reject)
    assert main(["run", str(QUICKSTART), "--out", str(tmp_path / "out")]) == 1
    result = capsys.readouterr()
    assert "Agent runs may cost money." in result.out
    assert "Stopped after 0 completed agent runs." in result.err


def test_skips_unfit_faults(tmp_path, capsys):
    source = tmp_path / "checks.py"
    source.write_text(
        '''
from prism import sdk

@sdk.step("empty")
def empty():
    return None

def answer(topic):
    return empty()

sdk.agent(answer, source="simulated")
sdk.case("hours")

@sdk.test
def got_none(run):
    assert run.output is None
''', encoding="utf-8",
    )
    out = tmp_path / "out"
    assert main(["run", str(source), "--yes", "--repeats", "1", "--out", str(out)]) == 0
    output = capsys.readouterr().out
    assert "the step already returned nothing" in output
    assert "the step had no input to remove" in output
    assert "no earlier case had a different output to reuse" in output
    data = json.loads((out / "runs.json").read_text())
    assert [item["id"] for item in data["conditions"]] == ["healthy", "builtin:empty:error"]


def test_async_custom_fault_and_sync_execution_outside_experiment():
    with registration() as experiment:
        @sdk.step("lookup")
        async def lookup(topic):
            return topic.upper()

        @sdk.fault(step="lookup", cause="A suffix appeared.", fix="Check the formatter.")
        async def add_suffix(original, topic):
            return (await original(topic)) + "!"

    fault = experiment.faults[0]
    run = asyncio.run(capture(lookup, Case("hours", {}), fault))
    assert run.output == "HOURS!"
    assert asyncio.run(lookup("hours")) == "HOURS"

    @sdk.step("sync lookup")
    def sync_lookup(topic):
        return topic

    assert sync_lookup("hours") == "hours"
    lost = Fault("lost", "sync lookup", "Input lost.", "Check the caller.", "input_lost")
    run = asyncio.run(capture(sync_lookup, Case("hours", {}), lost))
    assert run.output is None
    assert run.step("sync lookup").input == {"topic": None}
