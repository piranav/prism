"""Build results/ from real_runs.json (repo root). Adds plain wording and copies each
run's question and answer out of its trace. Never changes a test result."""
import json
from pathlib import Path

from prism.advice import advise
from prism.report import build

HERE = Path(__file__).parent
HAVE = ["final_correct", "follows_format", "cites_source", "answer_nonempty"]
WORDS = {  # condition: (cause, fix)
    "planner_drops_step": ("The planner skipped a step", "Fix the planner"),
    "research_empty": ("The search found nothing", "Fix the search"),
    "research_stale": ("The search found old pages", "Update the search index"),
    "handoff_lost": ("The facts were found, then lost", "Fix the handoff to the writer"),
    "writer_forgets": ("The writer lost its instructions", "Fix what the writer is told"),
    "writer_ignores_sources": ("The writer couldn't see the sources", "Pass the source list to the writer"),
}

source = HERE.parent / "real_runs.json"
data = json.loads((source if source.exists() else HERE / "runs.json").read_text(encoding="utf-8"))
for c in data["conditions"]:
    if c["id"] in WORDS:
        c["cause"], c["fix"] = WORDS[c["id"]]
for r in data["runs"]:
    r["input"] = r["trace"][0]["input"]["question"]
    r["output"] = r["trace"][-1]["output"]["answer"]
for name, content in (("runs", data), ("report", build(data)), ("advice", advise(data, HAVE))):
    (HERE / f"{name}.json").write_text(json.dumps(content, indent=1), encoding="utf-8")
