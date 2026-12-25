import copy

import pytest
from test_report import data

from prism.advice import advise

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
