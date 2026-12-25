"""Print the engine's advice for a local command."""

import json
from pathlib import Path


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
