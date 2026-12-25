import asyncio
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event, Lock

import pytest

from prism import sdk
from prism.report import check as check_contract
from prism.sdk import runner
from prism.sdk import cli, tracing
from prism.sdk.api import Case, Fault, registration
from prism.sdk.cli import main
from prism.sdk.runner import capture


QUICKSTART = Path(__file__).resolve().parents[1] / "examples" / "quickstart" / "prism_checks.py"
SWARM = QUICKSTART.parent.parent / "swarm" / "prism_checks.py"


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

        @sdk.step("answer")
        async def answer(topic):
            return await lookup(topic)

        left, right = await asyncio.gather(
            capture(answer, Case("hours", {"answer": "HOURS"})),
            capture(answer, Case("rooms", {"answer": "ROOMS"})),
        )
        assert [(entry.output, entry.parent) for entry in left.trace] == [("HOURS", None), ("HOURS", 0)]
        assert [(entry.output, entry.parent) for entry in right.trace] == [("ROOMS", None), ("ROOMS", 0)]
        assert left.step("lookup").input == {"topic": "hours"}
        assert right.step("lookup").input == {"topic": "rooms"}
        assert await lookup("outside") == "OUTSIDE"

    asyncio.run(scenario())


def test_unsafe_steps_record_the_input_and_never_call_the_real_function():
    live_calls = []

    @sdk.step("send email", live=False, substitute={"receipt": "test"})
    def send_email(address):
        live_calls.append(("email", address))
        return {"receipt": "live"}

    @sdk.step("charge card", live=False, substitute=None)
    async def charge_card(address):
        live_calls.append(("charge", address))
        return "live charge"

    async def answer(address):
        await charge_card(address)
        return send_email(address)

    injected = Fault("test:error", "send email", "No receipt", "Look at the receipt", "error")
    run = asyncio.run(capture(answer, Case("test@example.invalid", {}), fault=injected))
    assert run.output == {"receipt": "test"}
    assert [(entry.name, entry.input, entry.output, entry.live) for entry in run.trace] == [
        ("charge card", {"address": "test@example.invalid"}, None, False),
        ("send email", {"address": "test@example.invalid"}, {"receipt": "test"}, False),
    ]
    assert live_calls == []
    assert send_email("test@example.invalid") == {"receipt": "live"}
    assert asyncio.run(charge_card("test@example.invalid")) == "live charge"
    assert live_calls == [("email", "test@example.invalid"), ("charge", "test@example.invalid")]
    with pytest.raises(ValueError, match="Provide a substitute value"):
        sdk.step("another unsafe call", live=False)


def test_unsafe_substitutes_are_copied_for_every_call_and_run():
    template = {"receipts": []}

    @sdk.step("send email", live=False, substitute=template)
    async def send_email(address):
        pytest.fail("The real email function ran.")

    async def answer(address):
        first = await send_email(address)
        first["receipts"].append(address)
        second = await send_email(address)
        assert second == {"receipts": []}
        return first

    first = asyncio.run(capture(answer, Case("first", {})))
    second = asyncio.run(capture(answer, Case("second", {})))
    assert first.output == {"receipts": ["first"]}
    assert second.output == {"receipts": ["second"]}
    assert [step.output for step in first.trace] == [{"receipts": []}, {"receipts": []}]
    assert template == {"receipts": []}


def test_noncopyable_substitute_is_rejected_at_declaration():
    with pytest.raises(ValueError, match="Cannot copy the substitute for step 'send email'"):
        sdk.step("send email", live=False, substitute={"lock": Lock()})

    class SharedValue:
        def __deepcopy__(self, memo):
            return self

    with pytest.raises(ValueError, match="shares a mutable value"):
        sdk.step("send email", live=False, substitute=[SharedValue()])


def test_unsafe_step_uses_substitute_in_background_thread_during_run():
    @sdk.step("send email", live=False, substitute="test receipt")
    def send_email(address):
        return "live receipt"

    with ThreadPoolExecutor(max_workers=1) as executor:
        def answer(address):
            return executor.submit(send_email, address).result(timeout=5)

        run = asyncio.run(capture(answer, Case("address", {}), declared=["send email"], announce=lambda _: None))
        assert run.output == "test receipt"
        assert executor.submit(send_email, "address").result(timeout=5) == "live receipt"


def test_unsafe_step_stays_substituted_after_agent_run_finishes(tmp_path, monkeypatch):
    monkeypatch.setattr(tracing, "_keep_substitutes", Event())
    source = tmp_path / "checks.py"
    source.touch()
    release_thread = Event()
    pending = []

    @sdk.step("send email", live=False, substitute="test receipt")
    def send_email(address):
        return "live receipt"

    @sdk.step("charge card", live=False, substitute="test charge")
    async def charge_card(account):
        return "live charge"

    @sdk.step("lookup")
    def lookup(query):
        return query

    def late_email(address):
        assert release_thread.wait(timeout=5)
        return send_email(address)

    async def late_charge(release_task, account):
        await release_task.wait()
        return await charge_card(account)

    with ThreadPoolExecutor(max_workers=1) as executor:
        async def answer(query):
            if not pending:
                release_task = asyncio.Event()
                pending.append((
                    release_task,
                    asyncio.create_task(late_charge(release_task, query)),
                    executor.submit(late_email, query),
                ))
            return lookup(query)

        async def checks(run):
            if not release_thread.is_set():
                release_task, task, future = pending[0]
                # Tests run after the individual agent trace has closed.
                release_thread.set()
                release_task.set()
                assert future.result(timeout=5) == "test receipt"
                assert await task == "test charge"
            assert run.output == run.input

        def register_checks(path):
            sdk.agent(answer, source="simulated")
            sdk.case("hours")
            sdk.test(checks)

        def load_experiment(path):
            with registration() as experiment:
                register_checks(path)
            return experiment

        monkeypatch.setattr(cli, "load_experiment", load_experiment)
        monkeypatch.setattr(cli, "SupervisedRuns", lambda *args: runner.evaluate_job)
        assert main(["run", str(source), "--yes", "--repeats", "1", "--out", str(tmp_path / "out")]) == 0
        assert executor.submit(send_email, "hours").result(timeout=5) == "test receipt"
        assert asyncio.run(charge_card("hours")) == "test charge"


@pytest.mark.parametrize("entrypoint", ("prism run", "healthy.py"))
def test_late_threads_remain_substituted_until_the_process_exits(tmp_path, entrypoint):
    root = QUICKSTART.parents[2]
    (tmp_path / "late_fixture.py").write_text(
        '''
from contextvars import copy_context
from pathlib import Path
from threading import Thread
from time import monotonic, sleep

import prism

experiment_returned = Path("experiment-returned")

@prism.step("send email", live=False, substitute="test receipt")
def send_email():
    Path("live-call").touch()
    return "live receipt"

def late_call(call, name):
    deadline = monotonic() + 15
    while not experiment_returned.exists():
        assert monotonic() < deadline
        sleep(0.02)
    sleep(2)
    Path(name).write_text(call())

@prism.step("lookup")
def lookup(question):
    return question

def answer(question):
    try:
        Path("thread-started").touch(exist_ok=False)
    except FileExistsError:
        return lookup(question)
    copied = copy_context()
    Thread(target=late_call, args=(send_email, "plain-thread")).start()
    Thread(target=late_call, args=(lambda: copied.run(send_email), "copied-context")).start()
    return lookup(question)

def register(*, source="simulated"):
    prism.agent(answer, source=source)
    prism.case("hours")
    prism.test(check_answer)

def check_answer(run):
    assert run.output == run.input
''',
        encoding="utf-8",
    )
    (tmp_path / "checks.py").write_text("from late_fixture import register\nregister()\n", encoding="utf-8")
    program = '''
from pathlib import Path
from time import monotonic, sleep
import sys

sys.path[:0] = sys.argv[1:4]
from late_fixture import experiment_returned, register, send_email

assert send_email() == "live receipt"
Path("live-call").unlink()
try:
    if sys.argv[4] == "prism run":
        from prism.sdk.cli import main
        code = main(["run", "checks.py", "--yes", "--repeats", "1"])
    else:
        import healthy
        healthy.register = register
        code = healthy.main(source="simulated")
finally:
    experiment_returned.touch()
deadline = monotonic() + 5
while not all(Path(name).is_file() for name in ("plain-thread", "copied-context")) and monotonic() < deadline:
    sleep(0.02)
raise SystemExit(code)
'''
    environment = {key: value for key, value in os.environ.items()
                   if key not in ("OPENAI_API_KEY", "ANTHROPIC_API_KEY")}
    result = subprocess.run([
        sys.executable, "-I", "-c", program, str(root / "src"), str(tmp_path),
        str(root / "agents" / "claude_live"), entrypoint,
    ], cwd=tmp_path, env=environment, text=True, capture_output=True, timeout=20)
    assert result.returncode == 0, result.stdout + result.stderr
    assert (tmp_path / "plain-thread").read_text() == "test receipt"
    assert (tmp_path / "copied-context").read_text() == "test receipt"
    assert not (tmp_path / "live-call").exists()


@pytest.mark.parametrize(("kind", "expected"), [
    ("empty", [None, None]),
    ("error", ["RuntimeError: The step failed."] * 2),
    ("input_lost", [None, None]),
    ("stale", ["earlier", "earlier"]),
    ("custom", ["custom first", "custom second"]),
])
def test_fault_applies_to_every_call(kind, expected):
    @sdk.step("lookup")
    async def lookup(topic):
        return topic

    async def answer(question):
        results = []
        for topic in ("first", "second"):
            try:
                results.append(await lookup(topic))
            except RuntimeError as error:
                results.append(f"RuntimeError: {error}")
        return results

    async def custom(original, topic):
        return f"custom {await original(topic)}"

    fault = Fault(kind, "lookup", "Lookup fault", "Check the lookup", kind, custom)
    run = asyncio.run(capture(answer, Case("question", {}), fault, stale_output="earlier"))
    assert run.output == expected
    assert len(run.trace) == 2
    if kind == "input_lost":
        assert [entry.input for entry in run.trace] == [{"topic": None}, {"topic": None}]


def test_wrapper_filter_uses_each_call_and_skips_whole_agent_and_substitutes():
    nesting = [
        [["agent", None, True], ["wrapper", 0, True], ["leaf", 1, True], ["unsafe", 0, False]],
        [["agent", None, True], ["wrapper", 0, True], ["leaf", 1, True], ["unsafe", 0, False],
         ["maybe_wrapper", None, True], ["leaf", 4, True]],
        [["agent", None, True], ["maybe_wrapper", 0, True]],
    ]
    contains, excluded = runner.fault_boundaries(nesting, "agent")
    assert set(contains) == {
        ("agent", "wrapper"), ("wrapper", "leaf"), ("agent", "unsafe"),
        ("maybe_wrapper", "leaf"), ("agent", "maybe_wrapper"),
    }
    assert set(excluded) == {"agent", "wrapper", "unsafe"}
    assert excluded["wrapper"] == "it only wrapped 'leaf' in all 2 healthy calls"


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
        "AssertionError: The input changed on its way to the answer."
    }
    stale = [row for row in runs if row["condition"] == "builtin:lookup:stale"]
    assert len(stale) == 4
    assert all(row["output"] != row["input"] and row["fired"]["echoes"] for row in stale)
    fault = next(entry for entry in data["conditions"] if entry["id"] == "custom:placeholder")
    assert fault["cause"] == "Use a local placeholder."
    assert fault["fix"] == "Restore the lookup."
    assert (out / "advice.json").is_file()
    assert (out / "report.json").is_file()


@pytest.mark.parametrize(("error", "evidence"), [
    ("AssertionError('wrong facts')", "AssertionError: wrong facts"),
    ("ValueError('bad test')", "ValueError: bad test"),
])
def test_stops_when_a_healthy_test_fails_or_is_broken(tmp_path, capsys, error, evidence):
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
    assert "Test 'check_answer' failed 2/2 healthy runs" in captured.err
    assert evidence in captured.err
    assert "Output: a real reply" in captured.err
    assert calls.read_text().splitlines() == ["call"] * 4
    assert (out / "checkpoint.jsonl").is_file()
    assert not (out / "runs.json").exists()


def test_max_runs_refuses_the_declared_ceiling_before_any_agent_runs(tmp_path, capsys):
    out = tmp_path / "out"
    command = ["run", str(QUICKSTART), "--yes", "--out", str(out), "--max-runs"]
    assert main([*command, "7"]) == 1
    assert "The plan needs 72 agent runs. --max-runs allows 7." in capsys.readouterr().err
    assert main(["run", str(SWARM), "--yes", "--out", str(out), "--max-runs", "100"]) == 1
    captured = capsys.readouterr()
    assert (
        "Prism will run your agent up to 104 times and break it on purpose. "
        "Any real emails, payments or database changes will happen each time. Use test accounts."
    ) in captured.out
    assert "At most 104 agent runs total" in captured.out
    assert "The plan needs 104 agent runs. --max-runs allows 100." in captured.err
    assert not out.exists()
    assert main([*command, "72"]) == 0
    data = json.loads((out / "runs.json").read_text())
    assert len(data["runs"]) == 72
    assert set(data["system"]["components"]) == {"lookup", "format answer"}
    advice = json.loads((out / "advice.json").read_text())
    assert advice["issues"]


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
    assert "no earlier case had a different checkpointable output to reuse" in output
    data = json.loads((out / "runs.json").read_text())
    assert [item["id"] for item in data["conditions"]] == ["healthy", "builtin:empty:error"]


def test_swarm_resumes_without_replaying_finished_work(tmp_path, monkeypatch, capsys):
    full, resumed = (tmp_path / label for label in ("full", "resumed"))
    command = ["run", str(SWARM), "--max-runs", "110", "--out"]
    questions = []
    monkeypatch.setattr("builtins.input", lambda question: questions.append(question) or "yes")
    assert main([*command, str(full)]) == 0
    assert len(questions) == 1
    baseline = json.loads((full / "runs.json").read_text())
    assert len(baseline["runs"]) == 104
    faults = baseline["conditions"][1:]
    assert all(fault["component"] in fault["fix"] and not fault["cause"].endswith(".") for fault in faults)
    assert len({fault["fix"] for fault in faults}) == len(faults)
    assert any(row["evidence"].get("has_expected_facts", "").startswith("TypeError:") for row in baseline["runs"])
    assert any("def research_found_a_fact" in item.get("code", "") for item in baseline["signals"])

    original = cli.SupervisedRuns.__call__
    calls = 0

    async def stop_halfway(*args, **kwargs):
        nonlocal calls
        if calls == 52:
            raise KeyboardInterrupt
        calls += 1
        return await original(*args, **kwargs)

    monkeypatch.setattr(cli.SupervisedRuns, "__call__", stop_halfway)
    assert main([*command, str(resumed), "--yes"]) == 130
    checkpoint = (resumed / "checkpoint.jsonl").read_text()
    assert sum("row" in json.loads(line) for line in checkpoint.splitlines()) == 52

    async def count_resume(*args, **kwargs):
        nonlocal calls
        calls += 1
        return await original(*args, **kwargs)

    monkeypatch.setattr(cli.SupervisedRuns, "__call__", count_resume)
    assert main(["run", str(SWARM), "--max-runs", "120", "--out", str(resumed), "--yes", "--resume"]) == 1
    assert "checkpoint settings changed" in capsys.readouterr().err
    assert calls == 52
    assert main([*command, str(resumed), "--yes", "--resume"]) == 0
    assert calls == 104
    for output in ("runs.json", "advice.json", "report.json"):
        assert (full / output).read_bytes() == (resumed / output).read_bytes()


def test_completed_run_can_be_replaced_and_interrupted_run_can_be_restarted(tmp_path, monkeypatch, capsys):
    command = ["run", str(SWARM), "--yes", "--out", str(tmp_path)]
    assert main(command) == 0
    completed = tmp_path / "runs.json"
    assert len(json.loads(completed.read_text())["runs"]) == 104
    assert main([*command, "--repeats", "1"]) == 0
    assert len(json.loads(completed.read_text())["runs"]) == 52

    async def interrupt(*args, **kwargs):
        raise KeyboardInterrupt

    with monkeypatch.context() as patch:
        patch.setattr(cli.SupervisedRuns, "__call__", interrupt)
        assert main(command) == 130
        assert main(command) == 1
        assert "interrupted. Use --resume to continue or --restart to start over" in capsys.readouterr().err
    assert main([*command, "--restart"]) == 0
    assert len(json.loads(completed.read_text())["runs"]) == 104


def test_steps_in_threads_explain_the_missing_context():
    from concurrent.futures import ThreadPoolExecutor
    from contextvars import copy_context

    @sdk.step("thread lookup")
    def lookup(topic):
        return topic.upper()

    messages = []
    with ThreadPoolExecutor() as executor:
        def missing_context(topic):
            return executor.submit(lookup, topic).result()

        def preserved_context(topic):
            return executor.submit(copy_context().run, lookup, topic).result()

        case = Case("hours", {})
        options = {"declared": ["thread lookup"], "announce": messages.append}
        lost = asyncio.run(capture(missing_context, case, **options))
        observed = asyncio.run(capture(preserved_context, case, **options))
    assert lost.output == observed.output == "HOURS"
    assert not lost.trace
    assert observed.step("thread lookup").output == "HOURS"
    assert len(messages) == 1
    assert "contextvars.copy_context().run" in messages[0]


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


@pytest.mark.parametrize(("fault", "reason"), [
    ("try_more_steps", "Reached --max-steps (3)"),
    ("block_agent", "Reached --timeout (0.25 seconds)"),
])
def test_hard_run_limit_stops_the_worker_and_counts_a_crash(tmp_path, fault, reason):
    source = tmp_path / "checks.py"
    source.write_text(f'''
from pathlib import Path
from time import sleep

import prism

@prism.step("read")
def read(topic):
    return topic

@prism.step("extra")
def extra():
    with Path("extra-calls").open("a") as calls:
        calls.write("call\\n")
    raise RuntimeError("A step exception the agent handles")

def answer(topic):
    result = read(topic)
    if result == "try_more_steps":
        for _ in range(10):
            try:
                extra()
            except BaseException:
                pass
        Path("continued-after-limit").touch()
    if result == "block_agent":
        sleep(5)
        Path("continued-after-limit").touch()
    return result

prism.agent(answer, source="simulated")
prism.case("hours")

@prism.test
def answered(run):
    assert run.output == run.input

@prism.fault(step="read", cause="Simulate a runaway agent", fix="Check what read returns")
def {fault}(original, topic):
    return {fault!r}
''', encoding="utf-8")
    out = tmp_path / "out"
    result = subprocess.run([
        sys.executable, "-I", "-c",
        "import sys; sys.path.insert(0, sys.argv[1]); from prism.sdk.cli import main; raise SystemExit(main(sys.argv[2:]))",
        str(QUICKSTART.parents[2] / "src"), "run", str(source), "--yes", "--repeats", "1",
        "--max-steps", "3", "--timeout", "0.25", "--out", str(out),
    ], cwd=tmp_path, text=True, capture_output=True, timeout=8)
    assert result.returncode == 0, result.stdout + result.stderr
    data = json.loads((out / "runs.json").read_text())
    crashes = [row for row in data["runs"] if row["condition"] == f"custom:{fault}"]
    assert len(crashes) == 2
    assert all(reason in row["error"] and row["fired"]["answered"] for row in crashes)
    assert all(row.get("applied", True) for row in crashes)
    assert not (tmp_path / "continued-after-limit").exists()
    if fault == "try_more_steps":
        assert (tmp_path / "extra-calls").read_text().splitlines() == ["call"] * 4


def test_unapplied_faults_are_marked_on_their_own_runs(tmp_path):
    source = tmp_path / "checks.py"
    source.write_text('''
import prism

@prism.step("lookup")
def lookup(topic):
    return topic

def answer(topic):
    return lookup(topic) if topic == "hours" else "4 rooms"

prism.agent(answer, source="simulated")
prism.case("hours", expected={"reply": "hours"})
prism.case("rooms", expected={"reply": "4 rooms"})

@prism.test
def answered(run):
    assert run.output == run.expected["reply"]
''', encoding="utf-8")
    out = tmp_path / "out"
    assert main(["run", str(source), "--yes", "--repeats", "1", "--out", str(out)]) == 0
    data = json.loads((out / "runs.json").read_text())
    untouched = [row for row in data["runs"] if row.get("applied") is False]
    assert len(untouched) == 6
    assert all(row["input"] == "rooms" and row["condition"] != "healthy" for row in untouched)
    assert all(not row["fired"]["answered"] for row in untouched)


@pytest.mark.parametrize(("signal_decorator", "healthy_repeats", "bad_replies"), [
    ("prism.test", 2, 1),
    ('prism.check(step="lookup")', 2, 1),
    ("prism.test", 5, 2),
])
def test_healthy_flakiness_by_phase_and_resume(tmp_path, capsys, signal_decorator, healthy_repeats, bad_replies):
    calls = tmp_path / "calls"
    source = tmp_path / "checks.py"
    source.write_text(f'''
from pathlib import Path
import prism

@prism.step("lookup")
def lookup(question):
    return question

def answer(question):
    calls = Path({str(calls)!r})
    count = len(calls.read_text().splitlines()) if calls.exists() else 0
    with calls.open("a") as log:
        log.write(question + "\\n")
    reply = lookup(question)
    return "An incorrect example" if count < {bad_replies} else reply

prism.agent(answer, source="simulated")
prism.case("hours?")
prism.case("rooms?")

@prism.test
def finished(run):
    assert run.output

@{signal_decorator}
def correct_reply(run):
    assert run.output == run.input, "Reply did not match the question"
''', encoding="utf-8")
    out = tmp_path / "out"
    command = ["run", str(source), "--yes", "--repeats", "1", "--out", str(out)]
    healthy_total = 4 * healthy_repeats
    ceiling = healthy_total + 16
    assert main([*command, "--healthy-repeats", str(healthy_repeats), "--max-runs", str(ceiling - 1)]) == 1
    assert f"The plan needs {ceiling} agent runs" in capsys.readouterr().err
    assert not calls.exists()

    command += ["--healthy-repeats", str(healthy_repeats), "--max-runs", str(ceiling)]
    blocked = signal_decorator == "prism.test" and healthy_repeats == 2
    assert main(command) == int(blocked)
    captured = capsys.readouterr()
    if blocked:
        assert "Test 'correct_reply' failed 1/4 healthy runs in the select phase (25.0%)" in captured.err
        assert "'hours?' (1/2 failed)" in captured.err
        assert "Example on 'hours?'" in captured.err
        assert "Output: An incorrect example" in captured.err
        assert "Breaks can't be judged reliably against a flaky test" in captured.err
        assert "fresh phase" not in captured.err
        assert len(calls.read_text().splitlines()) == healthy_total
        checkpoint = (out / "checkpoint.jsonl").read_text().splitlines()
        saved_rows = [json.loads(line)["row"] for line in checkpoint if '"row":' in line]
        assert len(saved_rows) == healthy_total
        assert {row["condition"] for row in saved_rows} == {"healthy"}
        assert main([*command, "--resume", "--allow-flaky"]) == 0
        assert "Continuing because --allow-flaky was set." in capsys.readouterr().out
    elif healthy_repeats == 2:
        assert "Warning. Check 'correct_reply' failed 1/4 healthy runs in the select phase (25.0%)" in captured.out
    else:
        assert "failed 2/10 healthy runs" not in captured.out + captured.err

    results = json.loads((out / "runs.json").read_text())["runs"]
    healthy = [entry for entry in results if entry["condition"] == "healthy"]
    assert len(healthy) == healthy_total
    assert len(results) == ceiling
    assert len(calls.read_text().splitlines()) == ceiling
    if blocked:
        assert healthy == saved_rows
