"""Turn a runs file into the developer's story: what gets mixed up, and which check fixes it.

have = the tests a team already runs. Every other signal in the file is a check
they could add. Like report.py, all facts here are counts, never model output.
"""
import json

import numpy as np

from .report import _counts, check, tested
from .separability import condition_pairs, select, separation_table


def _confirmed(data, min_gap):
    """[s, p] True when signal s separates pair p the same way on both phases."""
    a, b = np.array(condition_pairs(len(data["conditions"]))).T
    fired, total = _counts(data, "select")
    f_fired, f_total = _counts(data, "fresh")
    rates, f_rates = fired / total, f_fired / f_total
    same_way = np.sign(rates[:, a] - rates[:, b]) == np.sign(f_rates[:, a] - f_rates[:, b])
    table = separation_table(rates, min_gap) & separation_table(f_rates, min_gap) & same_way
    return table, rates, (fired, total), (f_fired, f_total)


def _example(data, a, b, have):
    """One matching repeat of each failure, preferring runs that look the same."""
    runs = {(r["phase"], r["repeat"], r["condition"]): r for r in data["runs"]}
    best = None
    for (phase, repeat, condition), ra in runs.items():
        rb = runs.get((phase, repeat, b))
        if condition != a or rb is None:
            continue
        same_tests = all(ra["fired"][s] == rb["fired"][s] for s in have)
        same_output = ra.get("output") is not None and ra.get("output") == rb.get("output")
        rank = (same_tests, same_output, phase == "select", -repeat)
        if best is None or rank > best[0]:
            best = (rank, ra, rb)
    if best is None:
        return None
    (same_tests, same_output, *_), ra, rb = best
    side = lambda r: {"input": r.get("input"), "output": r.get("output"),
                      "failed": [s for s in have if r["fired"][s]]}
    return {"phase": ra["phase"], "repeat": ra["repeat"], "a": side(ra), "b": side(rb),
            "same_tests": same_tests, "same_output": same_output}


def _inside(contains):
    """The steps found at any depth inside each step."""
    inner = {}
    for outer, step in contains:
        inner.setdefault(outer, set()).add(step)
    found = {}
    for outer in inner:
        seen, waiting = set(), [outer]
        while waiting:
            new = inner.get(waiting.pop(), set()) - seen
            seen |= new
            waiting.extend(new)
        found[outer] = seen
    return found


def _issues(mixups, conditions, contains=()):
    """Group mix-ups into what a person would call one issue: two places to look.

    Ten ways for the planner to break and ten for the writer are not a hundred
    issues. They are one: you can't tell a planner problem from a writer problem.
    Two failures in the SAME step already point at one place, so they are kept
    apart in same_step instead of being counted. A step and the steps that run
    inside it are one place too: looking at the outer one leads to the inner one.
    """
    inside = _inside(contains)
    place = {c["id"]: c.get("component") or c["id"] for c in conditions}
    groups, same_step = {}, []
    for i, m in enumerate(mixups):
        a, b = place[m["a"]], place[m["b"]]
        if a == b or b in inside.get(a, ()) or a in inside.get(b, ()):
            same_step.append(i)
            continue
        groups.setdefault((m["kind"], frozenset((a, b))), []).append(i)
    order = {c["id"]: n for n, c in enumerate(conditions)}
    first = {}
    for c in conditions:
        first.setdefault(place[c["id"]], order[c["id"]])
    issues = []
    for (kind, places), members in groups.items():
        a, b = sorted(places, key=first.get)
        ids = {x for i in members for x in (mixups[i]["a"], mixups[i]["b"])}
        side = lambda p: {"component": p, "conditions": sorted((x for x in ids if place[x] == p), key=order.get)}
        issues.append({
            "kind": kind, "a": side(a), "b": side(b), "mixups": members,
            "checks": list(dict.fromkeys(mixups[i]["fix"]["check"] for i in members if mixups[i]["fix"])),
            "unsolved": sum(mixups[i]["fix"] is None for i in members),
        })
    return issues, same_step


def advise(data, have, min_gap=0.8, missed_weight=3.0):
    check(data)
    data, dropped = tested(data)
    ids = [s["id"] for s in data["signals"]]
    unknown = sorted(set(have) - set(ids))
    if unknown or not have:
        raise ValueError(f"unknown tests: {', '.join(unknown)}" if unknown else "list at least one test you have")
    if not any(r["phase"] == "fresh" for r in data["runs"]):
        raise ValueError("advice needs fresh runs, so that it is never based on luck")

    have = [s for s in ids if s in set(have)]
    owned = [ids.index(s) for s in have]
    conditions = [c["id"] for c in data["conditions"]]
    pairs = condition_pairs(len(conditions))
    table, rates, (fired, total), (f_fired, f_total) = _confirmed(data, min_gap)

    # Choose on selection runs only, then judge the choice on fresh runs.
    weights = [missed_weight if a == 0 else 1.0 for a, _ in pairs]
    chosen = select(rates, [s["cost"] for s in data["signals"]], owned=owned,
                    weights=weights, min_gap=min_gap)
    added = [s for s in chosen.signals if s not in owned]
    now = table[owned].any(axis=0)
    after = table[owned + added].any(axis=0)
    # Suggest only checks whose benefit was confirmed.
    added = [s for s in added if (table[s] & ~now).any()]

    def counts(s, c):
        return {"select": [int(fired[s, c]), int(total[c])], "fresh": [int(f_fired[s, c]), int(f_total[c])]}

    mixups = []
    for p, (a, b) in enumerate(pairs):
        if now[p]:
            continue
        options = [s for s in added if table[s, p]]
        fix = None
        if options:
            s = max(options, key=lambda s: (abs(rates[s, a] - rates[s, b]), int((table[s] & ~now).sum())))
            a_fails = rates[s, a] > rates[s, b]
            fix = {"check": ids[s],
                   "if_fails": conditions[a if a_fails else b],
                   "if_passes": conditions[b if a_fails else a],
                   "a": counts(s, a), "b": counts(s, b)}
        mixups.append({
            "a": conditions[a], "b": conditions[b],
            "kind": "unnoticed" if a == 0 else "mixed_up",
            "example": _example(data, conditions[a], conditions[b], have),
            "tests": [{"id": ids[s], "a": counts(s, a), "b": counts(s, b)} for s in owned],
            "fix": fix,
        })
    # Clearest first: same output, then same tests, then fixable.
    mixups.sort(key=lambda m: (m["kind"] != "unnoticed", not (m["example"] or {}).get("same_output"),
                               not (m["example"] or {}).get("same_tests"), m["fix"] is None))

    issues, same_step = _issues(mixups, data["conditions"], data["system"].get("contains", ()))
    apart = [p for p, (a, _) in enumerate(pairs) if a != 0]
    return {
        "version": 1, "source": data["source"], "system": data["system"],
        "conditions": data["conditions"], "signals": data["signals"],
        "settings": {"min_gap": min_gap, "missed_weight": missed_weight},
        "have": have,
        "not_tested": dropped,
        "add": [{"check": ids[s],
                 "solves": [[conditions[pairs[p][0]], conditions[pairs[p][1]]]
                            for p in np.flatnonzero(table[s] & ~now)]} for s in added],
        "no_help": [ids[s] for s in owned if not table[s].any()],
        "told_apart": {"now": int(now[apart].sum()), "after": int(after[apart].sum()), "of": len(apart)},
        "noticed": {"now": int(sum(now[p] for p in range(len(pairs)) if p not in apart)),
                    "after": int(sum(after[p] for p in range(len(pairs)) if p not in apart)),
                    "of": len(pairs) - len(apart)},
        "mixups": mixups,
        "issues": issues,
        "same_step": same_step,
    }


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)
