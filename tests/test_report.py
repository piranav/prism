import copy

import pytest

from prism.report import ContractError, build, check


def data(fired_by_condition, fresh=None, repeats=5, cost=1):
    """fired_by_condition: {condition: {signal: times fired}}; first is healthy."""
    runs = []
    for phase, src in (("select", fired_by_condition), ("fresh", fresh)):
        for c, sigs in (src or {}).items():
            for r in range(repeats):
                runs.append({"condition": c, "phase": phase, "repeat": r,
                             "fired": {s: r < n for s, n in sigs.items()}})
    first = next(iter(fired_by_condition.values()))
    return {"version": 1, "source": "simulated", "system": {"name": "t", "components": []},
            "conditions": [{"id": c, "label": c, "component": None, "what_we_did": ""} for c in fired_by_condition],
            "signals": [{"id": s, "label": s, "checks": "", "cost": cost} for s in first], "runs": runs}


BASE = {"healthy": {"x": 0, "y": 0}, "f": {"x": 5, "y": 0}, "g": {"x": 5, "y": 5}}
pair = lambda rep, a, b: next(p for p in rep["pairs"] if (p["a"], p["b"]) == (a, b))
find_test = lambda rep, i: next(t for t in rep["tests"] if t["id"] == i)


def test_confirmed_when_same_test_holds_up():
    rep = build(data(BASE, BASE))
    assert {p["status"] for p in rep["pairs"]} == {"confirmed"}
    assert rep["summary"]["told_apart"] == [1, 1]


def test_no_fresh_runs_is_never_called_confirmed():
    rep = build(data(BASE))
    assert {p["status"] for p in rep["pairs"]} == {"unchecked"}
    assert "NOT yet checked" in rep["summary"]["headline"]


def test_shaky_when_it_vanishes_on_fresh_runs():
    fresh = {**BASE, "g": {"x": 5, "y": 1}}
    p = pair(build(data(BASE, fresh)), "f", "g")
    assert p["status"] == "shaky" and "1 of 5" in p["why"]


def test_reversed_result_is_not_confirmation():
    d = {"healthy": {"x": 0}, "f": {"x": 5}}
    assert build(data(d, {"healthy": {"x": 5}, "f": {"x": 0}}))["pairs"][0]["status"] == "shaky"


def test_confused_pair_shows_closest_evidence():
    d = {"healthy": {"x": 0}, "f": {"x": 5}, "g": {"x": 4}}
    p = pair(build(data(d, d)), "f", "g")
    assert p["status"] == "confused" and p["evidence"]["select"]["gap"] == 0.2


def test_every_decision_has_the_right_reason():
    d = {"healthy": {"x": 0, "dup": 0, "none": 0}, "f": {"x": 5, "dup": 5, "none": 0}}
    rep = build(data(d, d))
    assert [find_test(rep, i)["decision"] for i in ("x", "dup", "none")] == ["keep", "duplicate", "no_help"]


def test_over_budget_is_explained():
    rep = build(data(BASE, BASE), budget=1)
    assert [t["decision"] for t in rep["tests"]].count("over_budget") == 1
    assert any("budget" in p["why"] for p in rep["pairs"] if p["status"] == "confused")


@pytest.mark.parametrize("damage", [
    lambda d: d.update(source="real"),
    lambda d: d["conditions"].reverse(),
    lambda d: d["runs"][0]["fired"].pop("x"),
    lambda d: d["runs"].append(d["runs"][0]),
    lambda d: d["signals"][0].update(cost=0),
    lambda d: d.update(runs=[r for r in d["runs"] if r["condition"] != "g"]),
])
def test_contract_violations_are_rejected(damage):
    d = copy.deepcopy(data(BASE))
    damage(d)
    with pytest.raises(ContractError):
        check(d)
