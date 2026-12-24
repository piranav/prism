"""Made-up data so the engine and the UI can be built before the swarm exists.

The failure chances below are invented. Never quote these numbers as a result.
"""
import json
import random
from pathlib import Path

CONDITIONS = [
    ("healthy", "Healthy", None, "Nothing. This is the normal system."),
    ("planner_drops_step", "Planner drops a step", "planner", "Removed one step from the plan."),
    ("research_empty", "Search returns nothing", "researcher", "Search always returned an empty list."),
    ("research_stale", "Search returns old pages", "researcher", "Swapped current pages for outdated ones."),
    ("handoff_lost", "Handoff lost", "researcher->writer", "The writer never received the research notes."),
    ("writer_forgets", "Writer forgets instructions", "writer", "Removed the user's formatting instructions."),
    ("writer_ignores_sources", "Writer ignores sources", "writer", "Hid the source list from the writer."),
]
# id, label, what it checks, cost, chance of failing under each condition above
SIGNALS = [
    ("final_correct", "Final answer is correct", "The answer contains the expected facts.", 3, [0, 1, 1, 1, 1, 0, .2]),
    ("plan_complete", "Plan has every step", "The plan covers each part of the question.", 1, [0, 1, 0, 0, 0, 0, 0]),
    ("sources_found", "Research found sources", "At least one source came back.", 1, [0, 0, 1, 0, 0, 0, 0]),
    ("notes_nonempty", "Research notes are not empty", "The notes contain text.", 1, [0, 0, 1, 0, 0, 0, 0]),
    ("cites_source", "Answer cites a source", "The answer links to a source.", 1, [0, 0, 1, 0, 1, 0, 1]),
    ("follows_format", "Answer follows the format", "The answer uses the requested format.", 1, [0, 0, 0, 0, 0, .75, 0]),
    ("judge_quality", "AI judge likes the answer", "A model scores the answer 4 or 5.", 5, [.2, .6, .9, .6, .8, .5, .5]),
    ("polite", "Answer is polite", "No rude wording.", 1, [0, 0, 0, 0, 0, 0, 0]),
]


def make(seed=7, repeats=5):
    rng = random.Random(seed)
    runs = [
        {"condition": c[0], "phase": phase, "repeat": r,
         "fired": {s[0]: rng.random() < s[4][i] for s in SIGNALS}}
        for phase in ("select", "fresh") for i, c in enumerate(CONDITIONS) for r in range(repeats)
    ]
    return {
        "version": 1, "source": "simulated",
        "system": {"name": "Research swarm (made-up sample)",
                   "components": ["planner", "researcher", "writer"],
                   "links": [["planner", "researcher"], ["researcher", "writer"]]},
        "conditions": [dict(zip(("id", "label", "component", "what_we_did"), c)) for c in CONDITIONS],
        "signals": [dict(zip(("id", "label", "checks", "cost"), s[:4])) for s in SIGNALS],
        "runs": runs,
    }


if __name__ == "__main__":
    out = Path(__file__).with_name("sample_runs.json")
    out.write_text(json.dumps(make(), indent=1), encoding="utf-8")
    print(f"Wrote {out}")
