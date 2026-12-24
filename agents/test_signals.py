import pytest

from .breaks import CONDITIONS
from .run import CASES
from .signals import evaluate
from .swarm import DOCUMENTS, read_documents, run_swarm, steps


def score_healthy_answer(answer, room_note="study rooms: 4 rooms", time_note="opening time: 9 a.m."):
    question, facts = CASES[2]
    notes = [
        {"topic": "study rooms", "fact": room_note, "source": "visit.txt"},
        {"topic": "opening time", "fact": time_note, "source": "visit.txt"},
    ]
    outputs = {
        "planner": {"steps": ["study rooms", "opening time"]},
        "researcher": {"notes": notes, "sources": ["visit.txt"]},
        "writer": {"answer": answer},
    }

    def model(stage, payload):
        return outputs[stage]

    stages = CONDITIONS[0].wrap(steps(model))
    trace = run_swarm(question, read_documents(DOCUMENTS / "current"), stages)
    return evaluate(question, facts, trace)[0]


@pytest.mark.parametrize("answer", [
    "- There are 4 study rooms. [visit.txt]\n- Opening time: 9 a.m. [visit.txt]",
    "- The library has four study rooms. [visit.txt]\n- It opens at 9:00 AM. [visit.txt]",
])
def test_correct_rephrasings_and_prefixed_notes_pass_every_check(answer):
    assert not any(score_healthy_answer(answer).values())


@pytest.mark.parametrize("answer", [
    "- There are 3 study rooms. [visit.txt]\n- Opening time: 9 a.m. [visit.txt]",
    "- There are 14 rooms. [visit.txt]\n- Opening time: 9 a.m. [visit.txt]",
    "- There are twenty-four study rooms. [visit.txt]\n- Opening time: 9 a.m. [visit.txt]",
    "- There are 4.5 rooms. [visit.txt]\n- Opening time: 9 a.m. [visit.txt]",
    "- There are 4 rooms. [visit.txt]\n- Opening time: 10 a.m. [visit.txt]",
    "- There are 4 rooms. [visit.txt]\n- Opening time: 9:01 a.m. [visit.txt]",
    "- There are 4 rooms. [visit.txt]\n- Opening time: 9 p.m. [visit.txt]",
])
def test_wrong_values_in_an_answer_fail_fact_checks(answer):
    fired = score_healthy_answer(answer)
    assert fired["final_correct"]
    assert fired["uses_notes"]
    assert not fired["research_current"]
    assert not fired["notes_grounded"]


@pytest.mark.parametrize(("room_note", "time_note"), [
    ("There are 3 study rooms.", "Opening time: 9 a.m."),
    ("There are 4 study rooms.", "Opening time: 10 a.m."),
])
def test_wrong_values_in_notes_fail_against_the_reference_and_source(room_note, time_note):
    answer = f"- {room_note} [visit.txt]\n- {time_note} [visit.txt]"
    fired = score_healthy_answer(answer, room_note, time_note)
    assert fired["research_current"]
    assert fired["notes_grounded"]
    assert fired["final_correct"]
    assert not fired["uses_notes"]
