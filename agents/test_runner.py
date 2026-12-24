import json
import subprocess
import sys
from copy import deepcopy
from dataclasses import replace
from io import StringIO
from pathlib import Path
from urllib.error import URLError

import pytest

from prism.report import check

from . import answer_only, models, rescore, run
from .breaks import CONDITIONS
from .checkpoint import open_checkpoint
from .models import MalformedReply, ProviderError, fake_model
from .swarm import COMPONENTS, DOCUMENTS, read_documents


def keyed_runs(data):
    return {(r["phase"], r["repeat"], r["condition"]): r for r in data["runs"]}


@pytest.mark.parametrize(("condition", "index", "direction", "field"), [
    ("planner_drops_step", 0, "output", "steps"),
    ("research_empty", 1, "input", "documents"),
    ("research_stale", 1, "input", "documents"),
    ("handoff_lost", 2, "input", "notes"),
    ("writer_forgets", 2, "input", "format"),
    ("writer_ignores_sources", 2, "input", "sources"),
])
def test_each_break_changes_its_trace(condition, index, direction, field):
    runs = keyed_runs(run.collect(5, fake_model, "simulated"))
    for phase in run.PHASES:
        for repeat in range(5):
            healthy = runs[phase, repeat, "healthy"]["trace"]
            broken = runs[phase, repeat, condition]["trace"]
            assert broken[:index] == healthy[:index]
            assert broken[index][direction][field] != healthy[index][direction][field]


def test_healthy_and_stale_documents_have_identical_filenames():
    runs = keyed_runs(run.collect(5, fake_model, "simulated"))
    for phase in run.PHASES:
        for repeat in range(5):
            healthy = runs[phase, repeat, "healthy"]["trace"][1]["input"]["documents"]
            stale = runs[phase, repeat, "research_stale"]["trace"][1]["input"]["documents"]
            assert healthy.keys() == stale.keys()
            assert healthy != stale


def test_same_offline_command_twice_produces_identical_bytes(tmp_path):
    path = tmp_path / "runs.json"
    command = [sys.executable, "-m", "agents.run", "--source", "fake", "--repeats", "50",
               "--out", str(path)]
    cwd = Path(__file__).resolve().parent.parent
    first = subprocess.run(command, cwd=cwd, check=True, capture_output=True)
    original = path.read_bytes()
    second = subprocess.run(command, cwd=cwd, check=True, capture_output=True)
    assert path.read_bytes() == original
    assert second.stdout == first.stdout


def test_fake_model_can_slip_at_each_stage():
    topics = ["opening time", "study rooms"]
    planner = {"question": "What are the opening time and how many study rooms are there?", "topics": topics}
    researcher = {"plan": {"steps": topics}, "documents": read_documents(DOCUMENTS / "current")}
    writer = {
        "format": "bullets",
        "notes": [{"topic": "study rooms", "fact": "4 rooms", "source": "visit.txt"}],
        "sources": ["visit.txt"],
    }
    outcomes = {stage: set() for stage in COMPONENTS}
    for seed in range(256):
        model = fake_model(seed)
        outcomes["planner"].add(len(model("planner", planner)["steps"]) == 2)
        outcomes["researcher"].add(len(model("researcher", researcher)["notes"]) == 2)
        outcomes["writer"].add(model("writer", writer)["answer"].startswith("- "))
    assert all(results == {False, True} for results in outcomes.values())


def test_condition_ids_never_reach_agents_or_tests(monkeypatch):
    model_inputs, test_inputs = [], []
    evaluate = run.evaluate

    def recording_factory(seed):
        model = fake_model(seed)

        def recording_model(component, payload):
            model_inputs.append((seed, component, deepcopy(payload)))
            return model(component, payload)

        return recording_model

    def recording_evaluate(question, facts, trace, signals):
        test_inputs.append((question, deepcopy(facts), deepcopy(trace)))
        return evaluate(question, facts, trace, signals)

    monkeypatch.setattr(run, "evaluate", recording_evaluate)
    original = run.collect(2, recording_factory, "simulated")
    baseline_model_inputs, baseline_test_inputs = model_inputs.copy(), test_inputs.copy()
    downstream = repr((baseline_model_inputs, baseline_test_inputs))
    assert all(condition.id not in downstream for condition in CONDITIONS)
    assert {seed for seed, _, _ in model_inputs[:2 * len(CONDITIONS) * len(COMPONENTS)]} == {0, 1}
    assert {seed for seed, _, _ in model_inputs[2 * len(CONDITIONS) * len(COMPONENTS):]} == {2, 3}

    model_inputs.clear()
    test_inputs.clear()
    renamed = tuple(replace(c, id=f"different_id_{index}") for index, c in enumerate(CONDITIONS))
    monkeypatch.setattr(run, "CONDITIONS", renamed)
    relabeled = run.collect(2, recording_factory, "simulated")

    assert model_inputs == baseline_model_inputs
    assert test_inputs == baseline_test_inputs
    for before, after in zip(original["runs"], relabeled["runs"], strict=True):
        assert before["condition"] != after["condition"]
        assert {**before, "condition": after["condition"]} == after


def test_offline_runs_have_complete_evidence_and_pass_contract(tmp_path, monkeypatch, capsys):
    def unexpected_network(*args, **kwargs):
        pytest.fail("The offline runner attempted a network request")

    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.setattr(models, "urlopen", unexpected_network)
    path = tmp_path / "runs.json"
    assert run.main(["--source", "fake", "--repeats", "5", "--out", str(path)]) == 0
    output = capsys.readouterr().out
    assert "70 simulated runs" in output
    assert "Total tokens reported: 0 input, 0 output" in output

    data = json.loads(path.read_text())
    check(data)
    assert data["source"] == "simulated"
    assert len(data["signals"]) == 15
    assert all(signal["cost"] == 1 for signal in data["signals"])
    assert len(data["runs"]) == 70
    for row in data["runs"]:
        assert [step["component"] for step in row["trace"]] == list(COMPONENTS)
        assert set(row["evidence"]) == {signal for signal, failed in row["fired"].items() if failed}
        assert all(reason.strip().endswith(".") for reason in row["evidence"].values())


def test_answer_group_contains_only_the_four_answer_checks(tmp_path):
    path = tmp_path / "runs.json"
    assert run.main(["--tests", "answer", "--repeats", "1", "--out", str(path)]) == 0
    data = json.loads(path.read_text())
    check(data)
    expected = {"final_correct", "follows_format", "cites_source", "answer_nonempty"}
    assert {signal["id"] for signal in data["signals"]} == expected
    assert all(set(row["fired"]) == expected for row in data["runs"])


def test_answer_only_command_projects_existing_runs_without_models(tmp_path, monkeypatch):
    original = run.collect(20, fake_model, "simulated")
    expected = run.collect(20, fake_model, "simulated", "answer")
    source, dest = tmp_path / "all.json", tmp_path / "answer.json"
    source.write_text(json.dumps(original), encoding="utf-8")

    def unexpected_model(*args):
        pytest.fail("The projection attempted to run a model")

    monkeypatch.setattr(run, "fake_model", unexpected_model)
    monkeypatch.setattr(run, "openai_model", unexpected_model)
    assert answer_only.main([str(source), "--out", str(dest)]) == 0
    projected = json.loads(dest.read_text(encoding="utf-8"))
    check(projected)
    assert projected == expected
    assert json.loads(source.read_text(encoding="utf-8")) == original


def test_rescore_replaces_stored_results_without_calling_models(tmp_path, monkeypatch):
    original = run.collect(2, fake_model, "simulated", "answer", healthy_only=True)
    first = original["runs"][0]
    first["trace"][-1]["output"]["answer"] = (
        "- We open at 9:00 AM. [visit.txt]\n- The loan period is three weeks. [services.txt]"
    )
    first["fired"]["final_correct"] = True
    first["evidence"]["final_correct"] = "A saved false alarm."
    source, dest = tmp_path / "original.json", tmp_path / "rescored.json"
    source.write_text(json.dumps(original), encoding="utf-8")

    def unexpected_model(*args):
        pytest.fail("Re-scoring attempted to call a model")

    monkeypatch.setattr(run, "fake_model", unexpected_model)
    monkeypatch.setattr(run, "openai_model", unexpected_model)
    assert rescore.main([str(source), "--out", str(dest)]) == 0
    result = json.loads(dest.read_text(encoding="utf-8"))
    assert result["signals"] == original["signals"]
    assert result["source"] == original["source"]
    assert len(result["runs"]) == len(original["runs"])
    assert result["runs"][0]["fired"]["final_correct"] is False
    assert result["runs"][0]["evidence"] == {}
    for rescored, stored in zip(result["runs"], original["runs"], strict=True):
        assert {**rescored, "fired": stored["fired"], "evidence": stored["evidence"]} == stored
    assert json.loads(source.read_text(encoding="utf-8")) == original


@pytest.mark.parametrize(("options", "planned"), [([], 42), (["--healthy-only"], 6)])
@pytest.mark.parametrize("include_cap", [False, True])
def test_openai_requires_enough_calls_before_provider_setup(monkeypatch, capsys, options, planned, include_cap):
    def unexpected_provider(*args):
        pytest.fail("OpenAI was set up before the call limit was checked")

    monkeypatch.setattr(run, "openai_model", unexpected_provider)
    cap = ["--max-calls", str(planned - 1)] if include_cap else []
    with pytest.raises(SystemExit) as error:
        run.main(["--source", "openai", "--repeats", "1", *options, *cap])
    assert error.value.code == 2
    captured = capsys.readouterr()
    assert f"Planned OpenAI calls: {planned}" in captured.out
    assert f"requires --max-calls of at least {planned}" in captured.err


def test_healthy_only_runs_two_phases_with_failure_counts_and_replies(tmp_path, monkeypatch, capsys):
    path = tmp_path / "healthy.json"
    calls = []
    incorrect_reply = "- There are 3 study rooms. [visit.txt]\n- There are 2 renewals. [services.txt]"

    def setup_provider(seed, settings, prompts, record_usage):
        model = fake_model(seed)

        def provider(stage, payload):
            calls.append((seed, stage))
            record_usage(1, 1)
            if seed == 1 and stage == "writer":
                return {"answer": incorrect_reply}
            return model(stage, payload)

        return provider

    monkeypatch.setattr(run, "openai_model", setup_provider)
    assert run.main([
        "--source", "openai", "--healthy-only", "--repeats", "1", "--max-calls", "6", "--out", str(path),
    ]) == 0
    assert calls == [(seed, stage) for seed in range(2) for stage in COMPONENTS]
    data = json.loads(path.read_text(encoding="utf-8"))
    assert [item["id"] for item in data["conditions"]] == ["healthy"]
    assert [row["phase"] for row in data["runs"]] == ["select", "fresh"]
    assert all(row["condition"] == "healthy" for row in data["runs"])

    output = capsys.readouterr().out
    assert "Planned OpenAI calls: 6 before retries" in output
    assert "Healthy recorded runs completed: 2" in output
    assert "final_correct: 1/2 failed" in output
    assert "uses_notes: 1/2 failed" in output
    assert "research_current: 0/2 failed" in output
    assert output.count(f"AI reply: {json.dumps(incorrect_reply)}") == 2
    assert "Total tokens reported: 6 input, 6 output" in output


def test_provider_error_stops_work_and_preserves_previous_runs(tmp_path, monkeypatch, capsys):
    path = tmp_path / "runs.json"
    path.write_text("previous results")
    calls = []
    planner = fake_model(0)

    def failing_provider(component, payload):
        calls.append(component)
        if component == "researcher":
            raise ProviderError("Test provider failed.")
        return planner(component, payload)

    def setup_provider(seed, settings, prompts, record_usage):
        assert "Planned OpenAI calls: 42" in capsys.readouterr().out
        return failing_provider

    def unexpected_evaluation(*args):
        pytest.fail("A provider error reached the evaluation checks")

    monkeypatch.setattr(run, "openai_model", setup_provider)
    monkeypatch.setattr(run, "evaluate", unexpected_evaluation)
    assert run.main(["--source", "openai", "--repeats", "1", "--max-calls", "42",
                     "--out", str(path)]) == 1
    assert calls == ["planner", "researcher"]
    captured = capsys.readouterr()
    assert "Test provider failed." in captured.err
    assert "usage unavailable for 2 reserved calls" in captured.out
    assert path.read_text() == "previous results"
    records = checkpoint_records(path)
    assert records[1:] == [{"call": True}, {"call": True}]


def checkpoint_records(path):
    checkpoint = path.with_name(path.name + ".checkpoint.jsonl")
    return [json.loads(line) for line in checkpoint.read_text().splitlines()]


def test_retry_counts_toward_cap_and_resume_skips_finished_runs(tmp_path, monkeypatch, capsys):
    path = tmp_path / "runs.json"
    args = ["--source", "openai", "--repeats", "1", "--out", str(path)]
    calls = []

    def setup_provider(seed, settings, prompts, record_usage):
        model = fake_model(seed)

        def provider(stage, payload):
            calls.append((seed, stage, deepcopy(payload)))
            record_usage(11, 5)
            if len(calls) == 1:
                raise MalformedReply("Test malformed reply.")
            return model(stage, payload)

        return provider

    monkeypatch.setattr(run, "openai_model", setup_provider)
    assert run.main([*args, "--max-calls", "42"]) == 1
    captured = capsys.readouterr()
    assert "Reached --max-calls (42), including retries." in captured.err
    assert "Total tokens reported: 462 input, 210 output" in captured.out
    assert len(calls) == 42
    assert calls[0] == calls[1]
    assert not path.exists()
    records = checkpoint_records(path)
    assert sum("call" in record for record in records) == 42
    saved_runs = [record["run"] for record in records if "run" in record]
    assert len(saved_runs) == 13

    with pytest.raises(SystemExit) as error:
        run.main([*args, "--resume", "--max-calls", "44"])
    assert error.value.code == 2
    captured = capsys.readouterr()
    assert "Planned OpenAI calls: 3 before retries (42 already counted)" in captured.out
    assert "requires --max-calls of at least 45" in captured.err
    assert len(calls) == 42

    assert run.main([*args, "--resume", "--max-calls", "45"]) == 0
    assert "Total tokens reported: 495 input, 225 output" in capsys.readouterr().out
    assert [stage for _, stage, _ in calls[42:]] == list(COMPONENTS)
    data = json.loads(path.read_text())
    check(data)
    assert len(data["runs"]) == 14
    assert data["runs"][:13] == saved_runs
    assert sum("call" in record for record in checkpoint_records(path)) == 45


@pytest.mark.parametrize("change", ["model", "prompt"])
def test_resume_rejects_a_different_model_or_prompt(tmp_path, monkeypatch, capsys, change):
    path = tmp_path / "runs.json"
    args = ["--source", "openai", "--repeats", "1", "--out", str(path), "--max-calls", "50"]
    calls = []

    def setup_provider(seed, settings, prompts, record_usage):
        def provider(stage, payload):
            calls.append((settings["model"], prompts[stage]))
            raise ProviderError("Test provider stopped.")
        return provider

    monkeypatch.setattr(run, "openai_model", setup_provider)
    assert run.main(args) == 1
    capsys.readouterr()
    saved = checkpoint_records(path)[0]["configuration"]
    assert saved["model"] == "gpt-6-luna"
    assert saved["prompts"] == models.PROMPTS

    if change == "model":
        args += ["--model", "gpt-4o-mini"]
    else:
        monkeypatch.setattr(run, "PROMPTS", {**models.PROMPTS, "planner": "Different JSON instructions."})

    assert run.main([*args, "--resume"]) == 1
    assert "checkpoint does not match" in capsys.readouterr().err
    assert calls == [("gpt-6-luna", models.PROMPTS["planner"])]


def test_two_malformed_replies_stop_without_a_completed_run(tmp_path, monkeypatch, capsys):
    path = tmp_path / "runs.json"

    def provider(stage, payload):
        raise MalformedReply("Test malformed reply.")

    monkeypatch.setattr(run, "openai_model", lambda *args: provider)
    assert run.main(["--source", "openai", "--repeats", "1", "--max-calls", "50",
                     "--out", str(path)]) == 1
    assert "Test malformed reply." in capsys.readouterr().err
    assert checkpoint_records(path)[1:] == [{"call": True}, {"call": True}]
    assert not path.exists()


def test_checkpoint_recovers_records_before_an_interrupted_append(tmp_path):
    path = tmp_path / "checkpoint.jsonl"
    configuration = {"version": 1}
    row = {"condition": "healthy", "phase": "select", "repeat": 0}
    with open_checkpoint(path, configuration, resume=False) as checkpoint:
        checkpoint.reserve_call(2)
        checkpoint.record_run(row)
    with path.open("ab") as file:
        file.write(b'{"call": tr')
    with open_checkpoint(path, configuration, resume=True) as checkpoint:
        assert checkpoint.calls == 1
        assert checkpoint.runs == [row]
        checkpoint.reserve_call(2)
    with open_checkpoint(path, configuration, resume=True) as checkpoint:
        assert checkpoint.calls == 2
        assert checkpoint.runs == [row]


def test_openai_transport_error_is_a_provider_error(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    def disconnected(request, *, timeout):
        assert request.get_header("Authorization") == "Bearer test-key"
        assert json.loads(request.data)["response_format"] == {"type": "json_object"}
        assert timeout > 0
        raise URLError("offline")

    monkeypatch.setattr(models, "urlopen", disconnected)
    with pytest.raises(ProviderError, match="OpenAI failed at planner"):
        openai_provider()("planner", {"question": "What is the opening time?"})


def openai_provider(seed=0, model_name=models.DEFAULT_OPENAI_MODEL, record_usage=lambda *_: None):
    return models.openai_model(seed, models.openai_settings(model_name), models.PROMPTS, record_usage)


@pytest.mark.parametrize("model_name", ["gpt-6-luna", "gpt-4o-mini"])
def test_openai_uses_model_specific_settings_and_reports_usage(monkeypatch, model_name):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    expected = {"steps": ["opening time"]}
    receipts = []

    def respond(request, *, timeout):
        body = json.loads(request.data)
        assert body["model"] == model_name
        assert body["max_completion_tokens"] == 512
        if model_name == "gpt-6-luna":
            assert body["reasoning_effort"] == "none"
            assert "seed" not in body
        else:
            assert body["seed"] == 5
            assert "reasoning_effort" not in body
        assert json.loads(body["messages"][-1]["content"]) == {"question": "What is the opening time?"}
        return StringIO(json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": json.dumps(expected)}}],
            "usage": {"prompt_tokens": 12, "completion_tokens": 7},
        }))

    monkeypatch.setattr(models, "urlopen", respond)
    model = openai_provider(5, model_name, lambda *counts: receipts.append(counts))
    assert model("planner", {"question": "What is the opening time?"}) == expected
    assert receipts == [(12, 7)]


@pytest.mark.parametrize(("reason", "content"), [
    ("stop", '{"steps":'),
    ("stop", '{"steps": [1]}'),
    ("length", '{"steps": ["opening time"]}'),
])
def test_openai_classifies_invalid_json_shape_and_truncation_as_malformed(monkeypatch, reason, content):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    receipts = []

    def respond(request, *, timeout):
        return StringIO(json.dumps({
            "choices": [{"finish_reason": reason, "message": {"content": content}}],
            "usage": {"prompt_tokens": 12, "completion_tokens": 7},
        }))

    monkeypatch.setattr(models, "urlopen", respond)
    with pytest.raises(MalformedReply, match="malformed planner reply"):
        model = openai_provider(record_usage=lambda *counts: receipts.append(counts))
        model("planner", {"question": "What is the opening time?"})
    assert receipts == [(12, 7)]
