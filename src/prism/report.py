"""Turn recorded runs into a report where every claim carries its evidence.

All wording comes from fixed templates filled with counts. No model writes any
of it, so an explanation can never disagree with the numbers.
See CONTRACT.md for both file formats.
"""
import numpy as np

from .separability import condition_pairs, covered, select, separation_table

PHASES = ("select", "fresh")


class ContractError(ValueError):
    pass


def check(data):
    """Raise ContractError with a readable message if data breaks the contract."""
    def need(ok, message):
        if not ok:
            raise ContractError(message)

    need(isinstance(data, dict), "file must contain a JSON object")
    for key in ("version", "source", "system", "conditions", "signals", "runs"):
        need(key in data, f"missing top-level field: {key}")
    need(data["version"] == 1, "version must be 1")
    need(data["source"] in ("simulated", "recorded"), "source must be simulated or recorded")
    conditions, signals = data["conditions"], data["signals"]
    need(len(conditions) >= 2, "need healthy plus at least one break")
    need(len(signals) >= 1, "need at least one signal")
    need(all(isinstance(pair, list) and len(pair) == 2 for pair in data["system"].get("contains", [])),
         "system.contains must be a list of [outer, inner] pairs")
    need(conditions[0].get("id") == "healthy", "the first condition must be healthy")
    for kind, items, fields in (
        ("condition", conditions, ("id", "label", "component", "what_we_did")),
        ("signal", signals, ("id", "label", "checks", "cost")),
    ):
        for item in items:
            for f in fields:
                need(f in item, f"{kind} {item.get('id', '?')} is missing {f}")
        ids = [i["id"] for i in items]
        need(len(ids) == len(set(ids)), f"{kind} ids must be unique")
    for s in signals:
        need(type(s["cost"]) in (int, float) and s["cost"] > 0, f"signal {s['id']}: cost must be above 0")

    c_ids, s_ids = {c["id"] for c in conditions}, {s["id"] for s in signals}
    seen = set()
    for i, r in enumerate(data["runs"]):
        for f in ("condition", "phase", "repeat", "fired"):
            need(f in r, f"run {i} is missing {f}")
        need(r["condition"] in c_ids, f"run {i}: unknown condition {r['condition']}")
        need(r["phase"] in PHASES, f"run {i}: phase must be select or fresh")
        need(set(r["fired"]) == s_ids, f"run {i}: fired must list every signal exactly once")
        need(all(type(v) is bool for v in r["fired"].values()), f"run {i}: fired values must be true/false")
        need(type(r.get("applied", True)) is bool, f"run {i}: applied must be true/false")
        need(r["condition"] != "healthy" or r.get("applied", True), f"run {i}: a healthy run has no break to apply")
        key = (r["condition"], r["phase"], r["repeat"])
        need(key not in seen, f"run {i}: duplicate {key}")
        seen.add(key)
    phases = {r["phase"] for r in data["runs"]}
    need("select" in phases, "no select runs")
    for phase in phases:
        for c in c_ids:
            need(any(r["phase"] == phase and r["condition"] == c for r in data["runs"]),
                 f"no {phase} runs for condition {c}")


def tested(data):
    """Keep only runs where the break really happened.

    A run whose question never used the broken step says nothing about the
    tests, so counting it would make them look blind. A break left without
    runs in every phase is dropped. Returns the data and the dropped ids.
    """
    runs = [r for r in data["runs"] if r.get("applied", True)]
    if len(runs) == len(data["runs"]):
        return data, []
    phases = {r["phase"] for r in data["runs"]}
    seen = {(r["condition"], r["phase"]) for r in runs}
    dropped = [c["id"] for c in data["conditions"] if any((c["id"], p) not in seen for p in phases)]
    kept = [c for c in data["conditions"] if c["id"] not in dropped]
    if len(kept) < 2:
        raise ContractError("no break happened in both the select and fresh runs")
    return {**data, "conditions": kept, "runs": [r for r in runs if r["condition"] not in dropped]}, dropped


def _counts(data, phase):
    """fired[s, c] and total[c] for one phase."""
    c_at = {c["id"]: i for i, c in enumerate(data["conditions"])}
    fired = np.zeros((len(data["signals"]), len(c_at)), dtype=int)
    total = np.zeros(len(c_at), dtype=int)
    for r in data["runs"]:
        if r["phase"] == phase:
            c = c_at[r["condition"]]
            total[c] += 1
            for s, sig in enumerate(data["signals"]):
                fired[s, c] += r["fired"][sig["id"]]
    return fired, total


def _join(items):
    items = list(items)
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def build(data, budget=None, min_gap=0.8, missed_weight=3.0):
    check(data)
    data, dropped = tested(data)
    conditions, signals = data["conditions"], data["signals"]
    pairs = condition_pairs(len(conditions))
    fired, total = _counts(data, "select")
    rates = fired / total
    has_fresh = any(r["phase"] == "fresh" for r in data["runs"])
    if has_fresh:
        f_fired, f_total = _counts(data, "fresh")
        f_rates = f_fired / f_total

    costs = [s["cost"] for s in signals]
    weights = np.array([missed_weight if a == 0 else 1.0 for a, _ in pairs])
    chosen = select(rates, costs, np.inf if budget is None else budget,
                    weights=weights, min_gap=min_gap)
    kept = chosen.signals
    table = separation_table(rates, min_gap)
    if has_fresh:
        # Confirmed means the SAME test separates the pair again, in the same
        # direction. A different test getting lucky does not count.
        a, b = np.array(pairs).T
        same_way = np.sign(rates[:, a] - rates[:, b]) == np.sign(f_rates[:, a] - f_rates[:, b])
        confirmed = table & separation_table(f_rates, min_gap) & same_way

    label = lambda c: conditions[c]["label"]
    pair_name = lambda p: (f"noticing {label(pairs[p][1])}" if pairs[p][0] == 0
                           else f"telling {label(pairs[p][0])} from {label(pairs[p][1])}")

    def evidence(s, a, b):
        out = {"signal": signals[s]["id"],
               "select": {"a": [int(fired[s, a]), int(total[a])],
                          "b": [int(fired[s, b]), int(total[b])],
                          "gap": round(float(abs(rates[s, a] - rates[s, b])), 3)}}
        if has_fresh:
            out["fresh"] = {"a": [int(f_fired[s, a]), int(f_total[a])],
                            "b": [int(f_fired[s, b]), int(f_total[b])],
                            "gap": round(float(abs(f_rates[s, a] - f_rates[s, b])), 3)}
        return out

    def counts_text(e, phase, a, b):
        (x, n), (y, m) = e[phase]["a"], e[phase]["b"]
        return f"failed {x} of {n} runs for {label(a)} and {y} of {m} for {label(b)}"

    pair_rows = []
    for p, (a, b) in enumerate(pairs):
        gaps = np.abs(rates[:, a] - rates[:, b])
        good = [s for s in kept if table[s, p]]
        solid = [s for s in good if has_fresh and confirmed[s, p]]
        if solid:
            status, best = "confirmed", max(solid, key=lambda s: gaps[s])
        elif good:
            status, best = ("shaky" if has_fresh else "unchecked"), max(good, key=lambda s: gaps[s])
        else:
            status, best = "confused", int(np.argmax(gaps))
        e = evidence(best, a, b)
        test = signals[best]["label"]
        if status == "confused" and table[best, p]:
            why = f"\"{test}\" would separate these, but it did not fit the budget."
        elif status == "confused":
            why = (f"No test separates these. The closest, \"{test}\", "
                   f"{counts_text(e, 'select', a, b)}: a gap of {e['select']['gap']:.2f}, "
                   f"and we need {min_gap:.2f}.")
        else:
            why = f"\"{test}\" {counts_text(e, 'select', a, b)}."
            if status == "confirmed":
                why += f" It held up on fresh runs: {counts_text(e, 'fresh', a, b)}."
            elif status == "shaky":
                why += f" But it did not hold up on fresh runs: {counts_text(e, 'fresh', a, b)}."
            else:
                why += " This has not been checked on fresh runs."
        pair_rows.append({"a": conditions[a]["id"], "b": conditions[b]["id"],
                          "kind": "notice" if a == 0 else "tell_apart",
                          "status": status, "why": why, "evidence": e})

    signal_rows = []
    kept_cover = covered(table, kept)
    for s, sig in enumerate(signals):
        others = [k for k in kept if k != s]
        mine = np.flatnonzero(table[s])
        only = [int(p) for p in mine if not covered(table, others)[p]]
        if s in kept:
            decision = "keep"
            why = f"Without it you lose {_join(pair_name(p) for p in only)}."
        elif len(mine) == 0:
            decision, why = "no_help", "It did not separate any of the breaks we tried."
        elif all(kept_cover[p] for p in mine):
            decision = "duplicate"
            why = "The kept tests already separate everything this one does."
        else:
            decision = "over_budget"
            why = f"It would add {_join(pair_name(p) for p in only)}, but it did not fit the budget."
        signal_rows.append({
            "id": sig["id"], "decision": decision, "why": why,
            "separates": [[conditions[pairs[p][0]]["id"], conditions[pairs[p][1]]["id"]] for p in mine],
            "only_this": [[conditions[pairs[p][0]]["id"], conditions[pairs[p][1]]["id"]] for p in only],
            "fired": {c["id"]: [int(fired[s, i]), int(total[i])] for i, c in enumerate(conditions)},
            "false_alarm": bool(fired[s, 0] > 0),
        })

    ok = "confirmed" if has_fresh else "unchecked"
    good = lambda kind: sum(r["kind"] == kind and r["status"] == ok for r in pair_rows)
    size = lambda kind: sum(r["kind"] == kind for r in pair_rows)
    n_confused = sum(r["status"] == "confused" for r in pair_rows)
    n_shaky = sum(r["status"] == "shaky" for r in pair_rows)
    checked = "confirmed on fresh runs" if has_fresh else "NOT yet checked on fresh runs"
    return {
        "version": 1, "source": data["source"], "system": data["system"],
        "not_tested": dropped,
        "conditions": conditions, "signals": signals,
        "settings": {"min_gap": min_gap, "missed_weight": missed_weight, "budget": budget},
        "summary": {
            "headline": (f"{len(kept)} of {len(signals)} tests notice {good('notice')} of "
                         f"{size('notice')} breaks and tell apart {good('tell_apart')} of "
                         f"{size('tell_apart')} pairs, {checked}."),
            "checked_on_fresh_runs": has_fresh,
            "tests_kept": len(kept), "tests_total": len(signals),
            "cost_kept": chosen.cost, "cost_total": float(sum(costs)),
            "noticed": [good("notice"), size("notice")],
            "told_apart": [good("tell_apart"), size("tell_apart")],
            "confused": n_confused, "shaky": n_shaky,
        },
        "pairs": pair_rows, "tests": signal_rows,
    }
