> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Run Prism on a Python agent

From the repository root, install Prism in a clean virtual environment and run
the included library example. The example uses an in-memory dictionary and
needs no API key. The lookup and answer formatter are separate steps.
The existing answer test can fail when either step breaks.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e .
prism run examples/quickstart/prism_checks.py --yes --max-runs 72
prism check .prism/runs.json
```

Open `.prism/advice.json` to see which problems the existing tests leave you
unsure how to fix. Open `.prism/report.json` for the run counts behind the advice.
For the local web report, build the UI with `npm ci` and `npm run build` in
`web/`, then run `prism open` from the repository root and open the printed URL.

To try your own agent, mark its synchronous or asynchronous functions with
`@prism.step("step name")`. Register a function that accepts one input string with
`prism.agent(answer)`, add cases with `prism.case(input, expected={...})`, and
register existing tests with `@prism.test`. Use `@prism.check(step="step name")`
for extra checks you might add. Tests receive `run.input`, `run.output`,
`run.expected`, and recorded steps such as `run.step("lookup").output`.
An exception counts as a failed test, and the recorded evidence shows its type
and message. Prism stops before injecting faults if an existing test fails
more than 20% of healthy runs in either phase. The stop message shows the
counts, affected questions, and an example. Checks you might add only trigger
warnings. Use `--resume --allow-flaky` to keep the saved runs and continue.

For a step with real side effects, supply a safe test value.

```python
@prism.step("send email", live=False, substitute={"sent": True, "id": "test-email"})
def send_email(address, message):
    return mail_client.send(address, message)
```

Once the experiment starts, each call returns its own deep copy of the
substitute until the process exits. This covers background threads, including
work that finishes after the last agent run. Prism records calls that have a
run's recording context. In a process that has yet to start a Prism experiment,
the step calls the original function normally. Give Prism a value it can
deep-copy. An explicit `substitute=None` is valid. Prism skips faults on
substitute-only steps.

Use `source="simulated"` when registering an agent with fake model outputs.
Omit `--yes` to review the maximum run count and confirm it before the agent
starts. Agent runs may cost money. `--max-runs` caps the combined total,
including both selection and fresh runs and any interrupted attempts.
Prism loads the configuration in a fresh process for each agent run.
`--max-steps` allows up to 50 step calls by default, including nested and
repeated calls. `--timeout` gives the agent 120 seconds by default before
scoring begins. Exceeding either limit ends the run and records a crash.
The crash is shown as a failure for each test that could not run.
`--repeats` controls the repetitions per case in each phase.
`--healthy-repeats` sets the repetitions for healthy runs separately and
defaults to `--repeats`. Both count toward `--max-runs`.

Prism saves each finished run in `.prism/checkpoint.jsonl`. After a stop, add
`--resume` to the original command and keep the same cases, tests, faults,
and limits. Use a new `--out` directory to start a different experiment.

Prism applies a fault to every call of its target step in a run. A missing
input is replaced with `None` while preserving the function's argument shape.
A stale reply uses a checkpointable Python value from an earlier healthy
execution of a different case in the same phase. Conditions use the same case schedule even when a fault cannot
apply to every case. The runner prints how many healthy cases each partial
fault fits. A fault run where the fault did not apply has `applied: false`.

`runs.json` includes `system.contains` with the direct outer and inner steps
observed during healthy runs. Prism skips faults on the registered agent and
on steps that wrap exactly one call to the same inner step every time.

You can register a custom fault with cause and fix text.

```python
@prism.fault(step="lookup", cause="Lookup returned an empty string.",
           fix="Check how the lookup handles empty records.")
def blank_lookup(original, *args, **kwargs):
    return ""
```

The original function is available if you need to modify its inputs or result.
Use an async fault to await an async original function.

When submitting a step to a thread pool, pass it through
`contextvars.copy_context().run` so the worker keeps the active recording.
