# The files that connect everything

An agent run writes **runs.json** -> `src/prism/` turns it into **advice.json** and **report.json**
-> `web/` shows them. `advice.json` is the first screen. `report.json` is the detail behind it.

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
- Optional `system.contains`: `[[outer, inner], ...]`, which step runs directly inside which.
- `source`: `simulated` if any model output is faked, `recorded` if a real model ran.
- Optional run field `applied`: `false` if the break never happened in that run, for example because
  the question didn't use the broken step. The engine ignores those runs.
- Optional run fields: `input` (what the user asked) and `output` (what the user got), as plain text.
- Optional condition fields: `cause` ("The search found nothing") and `fix` ("Fix the search").
  Without them, screens fall back to `label`.
- Optional signal field: `code`, the check's source, ready to paste into a test file.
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

## advice.json
Made by `python -m prism advise runs.json --have <ids of tests the team already runs>`.
See `results/advice.json` for a real one.
- `mixups[]`: failures the team's tests can't tell apart, clearest example first.
  - `kind`: `mixed_up`, or `unnoticed` when `a` is healthy.
  - `example`: one real run of each, with `input`, `output` and the tests that `failed`.
    `same_output` and `same_tests` say whether they match. Never claim a match when false.
  - `tests[]`: counts for the tests they have, as `[times failed, runs]`.
  - `fix`: the check to add, with `if_fails` and `if_passes` naming the failure each result
    points to. **This only holds between `a` and `b`**, not for every possible failure.
    `null` means no check in the file separates them. Say so plainly.
- `issues[]`: **what to show people.** Mix-ups grouped by the two places a developer would look.
  Ten planner failures and ten writer failures are one issue, not a hundred.
  - `kind`: `mixed_up` or `unnoticed` (the tests missed it; `a` is healthy).
  - `a`, `b`: a `component` and its `conditions`. `mixups`: indexes into `mixups[]`, clearest first.
  - `checks`: the checks that solve it. `unsolved`: how many of its mix-ups no check solves.
- `same_step[]`: mix-ups inside one step, or between a step and one that runs inside it. The developer already knows where to look, so these are
  not issues. Show them only in the detail.
- `add[]`: the checks to add and which mix-ups each one solves.
- `no_help[]`: tests they have that separated nothing we tried.
- `told_apart`, `noticed`: `now`, `after` and `of`.
- `not_tested[]`: ids of breaks that never happened often enough to judge. They are left out of every
  count and every list above. `report.json` has it too.

Only benefits confirmed on fresh runs are ever suggested.
