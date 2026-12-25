# Run Prism on a Python agent

From the repository root, install Prism in a clean virtual environment and run
the included library example. The example uses an in-memory dictionary and
needs no API key.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e .
python -m prism.sdk run agents/quickstart/prism_checks.py --yes --max-runs 40
python -m prism check .prism/runs.json
```

Open `.prism/advice.json` to see which problems the existing tests leave you
unsure how to fix. Open `.prism/report.json` for the run counts behind the advice.

To try your own agent, mark its synchronous or asynchronous functions with
`@sdk.step("step name")`. Register a function that accepts one input string with
`sdk.agent(answer)`, add cases with `sdk.case(input, expected={...})`, and
register existing tests with `@sdk.test`. Use `@sdk.check(step="step name")`
for extra checks you might add. Tests receive `run.input`, `run.output`,
`run.expected`, and recorded steps such as `run.step("lookup").output`.
A test or check fails when it raises `AssertionError`. Other exceptions stop
the experiment so you can fix the test.

Use `source="simulated"` when registering an agent with fake model outputs.
Omit `--yes` to review the exact number of healthy runs first and the number
of fault runs after Prism sees which steps fit. Agent runs may cost money.
`--max-runs` caps the combined total, including both selection and fresh
runs. `--repeats` controls the repetitions per case in each phase.

Prism applies a fault to the first call of its target step in a run. A missing
input is replaced with `None` while preserving the function's argument shape.
A stale reply comes from an earlier healthy execution of a different case in
the same phase. Conditions use the same case schedule even when a fault cannot
apply to every case. The runner prints how many healthy cases each partial
fault fits.

You can register a custom fault with cause and fix text.

```python
@sdk.fault(step="lookup", cause="Lookup returned an empty string.",
           fix="Check how the lookup handles empty records.")
def blank_lookup(original, *args, **kwargs):
    return ""
```

The original function is available if you need to modify its inputs or result.
Use an async fault to await an async original function.
