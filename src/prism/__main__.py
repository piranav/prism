"""python -m prism check runs.json
python -m prism report runs.json [-o report.json] [--budget N]
python -m prism advise runs.json --have test_a,test_b [-o advice.json]"""
import argparse
import json
import sys
from pathlib import Path

from .advice import advise
from .report import ContractError, build, check


def print_advice(adv, out):
    if out:
        Path(out).write_text(json.dumps(adv, indent=2), encoding="utf-8")
    label = {x["id"]: x["label"] for x in adv["conditions"] + adv["signals"]}
    if adv["source"] == "simulated":
        print("SIMULATED DATA - not a real result\n")
    t = adv["told_apart"]
    print(f"Your tests tell apart {t['now']} of {t['of']} pairs of failures. With the checks below: {t['after']}.")
    n = len(adv["issues"])
    print(f"{n} issue{'' if n == 1 else 's'}")
    for issue in adv["issues"]:
        m = adv["mixups"][issue["mixups"][0]]
        print(f"\n{label[m['a']]} / {label[m['b']]}")
        if m["fix"]:
            f = m["fix"]
            print(f"  Add: {label[f['check']]}\n  Fails -> {label[f['if_fails']]}\n  Passes -> {label[f['if_passes']]}")
        else:
            print("  No check in this file tells these apart.")
        more = len(issue["mixups"]) - 1
        if more:
            print(f"  And {more} more like it between {issue['a']['component']} and {issue['b']['component']}.")
    if adv["no_help"]:
        print("\nDid not help with anything we tried: " + ", ".join(label[s] for s in adv["no_help"]))


def main():
    p = argparse.ArgumentParser(prog="prism")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check").add_argument("runs")
    r = sub.add_parser("report")
    r.add_argument("runs")
    r.add_argument("-o", "--out")
    r.add_argument("--budget", type=float)
    r.add_argument("--min-gap", type=float, default=0.8)
    r.add_argument("--missed-weight", type=float, default=3.0)
    v = sub.add_parser("advise")
    v.add_argument("runs")
    v.add_argument("--have", required=True, help="comma-separated ids of the tests you already run")
    v.add_argument("-o", "--out")
    a = p.parse_args()
    try:
        data = json.loads(Path(a.runs).read_text(encoding="utf-8"))
        if a.cmd == "check":
            check(data)
            print(f"OK: {len(data['runs'])} runs follow the contract")
            return
        if a.cmd == "advise":
            print_advice(advise(data, a.have.split(",")), a.out)
            return
        rep = build(data, a.budget, a.min_gap, a.missed_weight)
    except (ContractError, ValueError, OSError) as e:
        sys.exit(f"Problem: {e}")
    if a.out:
        Path(a.out).write_text(json.dumps(rep, indent=2), encoding="utf-8")
    names = {x["id"]: x["label"] for x in rep["conditions"] + rep["signals"]}
    if rep["source"] == "simulated":
        print("SIMULATED DATA - not a real result\n")
    print(rep["summary"]["headline"])
    for title, status in (("Confused", "confused"), ("Shaky", "shaky")):
        rows = [x for x in rep["pairs"] if x["status"] == status]
        if rows:
            print(f"\n{title}:")
        for x in rows:
            print(f"- {names[x['a']]} / {names[x['b']]}\n    {x['why']}")
    print("\nTests:")
    for t in rep["tests"]:
        print(f"- [{t['decision']}] {names[t['id']]}\n    {t['why']}")


main()
