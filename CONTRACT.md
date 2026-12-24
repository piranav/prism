# The two files that connect everything

`agents/` writes **runs.json** -> `src/prism/` turns it into **report.json** -> `web/` shows it.

"Signal" is the general word for a test. "Condition" is healthy, or one break.

## runs.json
```json
{
  "version": 1,
  "source": "simulated",
  "system": {"name": "Research swarm", "components": ["planner", "researcher", "writer"],
             "links": [["planner", "researcher"], ["researcher", "writer"]]},
  "conditions": [
    {"id": "healthy", "label": "Healthy", "component": null, "what_we_did": "Nothing."},
    {"id": "handoff_lost", "label": "Handoff lost", "component": "researcher->writer",
     "what_we_did": "The writer never received the research notes."}
  ],
  "signals": [
    {"id": "final_correct", "label": "Final answer is correct",
     "checks": "The answer contains the expected facts.", "cost": 3}
  ],
  "runs": [
    {"condition": "handoff_lost", "phase": "select", "repeat": 0,
     "fired": {"final_correct": true},
     "evidence": {"final_correct": "Expected 'Paris'; the answer was empty."},
     "trace": [{"component": "planner", "input": "...", "output": "..."}]}
  ]
}
```
- `fired: true` means **the test failed** (it raised an alarm).
- `healthy` is always the first condition.
- Every run lists every signal. Never guess a missing value: repeat the run.
- `phase`: `select` runs choose the tests. `fresh` runs only check that choice.
- `source`: `simulated` if any model output is faked, `recorded` if a real model ran.
- `evidence` and `trace` are optional for the engine, but `agents/` must write them.
- `cost` is above 0 and uses one unit throughout (tokens, cents or seconds).

## report.json
See `examples/sample_report.json`. The parts that matter:
- `summary.headline`: the one-sentence answer.
- `pairs[]`: `status`, a plain `why`, and `evidence` as `[times failed, runs]`.
  - `confirmed`: a kept test separates them, and did so again on fresh runs
  - `shaky`: it separated them at first, but not on fresh runs
  - `unchecked`: there were no fresh runs
  - `confused`: no kept test separates them
  - `kind: notice` compares healthy with a break. `tell_apart` compares two breaks.
- `tests[]`: `decision` (`keep`, `duplicate`, `no_help`, `over_budget`), a `why`, and
  `fired` counts for every condition, which is the heatmap.
- "Confused" is not always transitive: A~B and B~C does not prove A~C. Show pairs.
