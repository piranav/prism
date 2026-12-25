import copy

import pytest
from test_report import data

from prism.advice import advise
from prism.report import ContractError, build

BASE = {"healthy": {"x": 0, "y": 0, "z": 0}, "f": {"x": 5, "y": 0, "z": 0}, "g": {"x": 5, "y": 5, "z": 0}}


def test_suggests_the_check_and_says_what_each_result_means():
    a = advise(data(BASE, BASE), ["x"])
    assert [m["check"] for m in a["add"]] == ["y"]
    (m,) = a["mixups"]
    assert (m["a"], m["b"]) == ("f", "g")
    assert (m["fix"]["if_fails"], m["fix"]["if_passes"]) == ("g", "f")
    assert a["told_apart"] == {"now": 0, "after": 1, "of": 1}


def test_does_not_suggest_a_check_that_vanishes_on_fresh_runs():
    a = advise(data(BASE, {**BASE, "g": {"x": 5, "y": 1, "z": 0}}), ["x"])
    assert a["add"] == [] and a["mixups"][0]["fix"] is None and a["told_apart"]["after"] == 0


def test_reversed_on_fresh_runs_is_not_confirmed():
    d = {"healthy": {"x": 0, "y": 0}, "f": {"x": 5, "y": 0}, "g": {"x": 5, "y": 5}}
    a = advise(data(d, {**d, "f": {"x": 5, "y": 5}, "g": {"x": 5, "y": 0}}), ["x"])
    assert a["mixups"][0]["fix"] is None


def test_unnoticed_failure_comes_first():
    d = {**BASE, "h": {"x": 0, "y": 0, "z": 5}}
    a = advise(data(d, d), ["x"])
    assert a["mixups"][0]["kind"] == "unnoticed" and a["mixups"][0]["fix"]["check"] == "z"


def test_no_help_and_same_output_example():
    d = data(BASE, BASE)
    for r in d["runs"]:
        r["input"], r["output"] = "q", "same" if r["repeat"] == 3 else r["condition"]
    a = advise(d, ["x", "z"])
    assert a["no_help"] == ["z"]
    assert a["mixups"][0]["example"]["same_output"] and a["mixups"][0]["example"]["repeat"] == 3


def test_needs_fresh_runs_and_known_tests():
    with pytest.raises(ValueError, match="fresh"):
        advise(data(BASE), ["x"])
    with pytest.raises(ValueError, match="unknown"):
        advise(data(copy.deepcopy(BASE), BASE), ["nope"])


def test_many_failures_in_two_places_are_one_issue():
    d = {"healthy": {"x": 0, "y": 0}, "p1": {"x": 5, "y": 0}, "p2": {"x": 5, "y": 0},
         "w1": {"x": 5, "y": 5}, "w2": {"x": 5, "y": 5}}
    raw = data(d, d)
    for c in raw["conditions"][1:]:
        c["component"] = "planner" if c["id"].startswith("p") else "writer"
    a = advise(raw, ["x"])
    assert len(a["mixups"]) == 6
    (issue,) = a["issues"]
    assert (issue["a"]["component"], issue["b"]["component"]) == ("planner", "writer")
    assert issue["a"]["conditions"] == ["p1", "p2"] and issue["checks"] == ["y"] and issue["unsolved"] == 0
    assert len(issue["mixups"]) == 4 and len(a["same_step"]) == 2


def test_each_missed_step_is_its_own_issue():
    d = {"healthy": {"x": 0}, "f": {"x": 0}, "g": {"x": 0}}
    raw = data(d, d)
    raw["conditions"][1]["component"], raw["conditions"][2]["component"] = "planner", "writer"
    kinds = [i["kind"] for i in advise(raw, ["x"])["issues"]]
    assert kinds.count("unnoticed") == 2 and kinds.count("mixed_up") == 1


def test_a_step_and_what_runs_inside_it_are_one_place():
    d = {"healthy": {"x": 0}, "team": {"x": 5}, "agent": {"x": 5}, "tool": {"x": 5}, "writer": {"x": 5}}
    raw = data(d, d)
    for c in raw["conditions"][1:]:
        c["component"] = c["id"]
    raw["system"]["contains"] = [["team", "agent"], ["agent", "tool"], ["agent", "agent"]]
    a = advise(raw, ["x"])
    assert [(i["a"]["component"], i["b"]["component"]) for i in a["issues"]] == [
        ("team", "writer"), ("agent", "writer"), ("tool", "writer")]
    assert len(a["same_step"]) == 3  # team/agent, agent/tool and team/tool


def test_two_steps_side_by_side_inside_one_step_stay_apart():
    d = {"healthy": {"x": 0}, "search": {"x": 5}, "write": {"x": 5}}
    raw = data(d, d)
    for c in raw["conditions"][1:]:
        c["component"] = c["id"]
    raw["system"]["contains"] = [["team", "search"], ["team", "write"]]
    a = advise(raw, ["x"])
    assert len(a["issues"]) == 1 and a["same_step"] == []


def test_runs_where_the_break_never_happened_do_not_count():
    # f only applies to 5 of 10 questions, and the test catches it every time.
    d = {"healthy": {"x": 0}, "f": {"x": 5}, "g": {"x": 10}}
    raw = data(d, d, repeats=10)
    assert advise(raw, ["x"])["noticed"] == {"now": 1, "after": 1, "of": 2}
    for r in raw["runs"]:
        if r["condition"] == "f" and r["repeat"] >= 5:
            r["applied"] = False
    a = advise(raw, ["x"])
    assert a["noticed"] == {"now": 2, "after": 2, "of": 2} and a["not_tested"] == []


def test_a_break_that_never_happened_is_left_out():
    d = {"healthy": {"x": 0}, "f": {"x": 0}, "g": {"x": 5}}
    raw = data(d, d)
    for r in raw["runs"]:
        if r["condition"] == "f" and r["phase"] == "fresh":
            r["applied"] = False
    a = advise(raw, ["x"])
    assert a["not_tested"] == ["f"] and a["noticed"]["of"] == 1 and a["mixups"] == []
    assert build(raw)["not_tested"] == ["f"]


def test_healthy_runs_cannot_be_marked_as_not_applied():
    raw = data(BASE, BASE)
    raw["runs"][0]["applied"] = False
    with pytest.raises(ContractError, match="healthy"):
        advise(raw, ["x"])
