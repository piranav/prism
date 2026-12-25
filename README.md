> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Prism (working title)

**Your AI tests can say something broke. Can they say what?**

Prism breaks an AI agent system on purpose, records which tests notice, and finds the
problems those tests cannot tell apart. Then it picks the cheapest tests that can.

1. **Break it** in several known ways.
2. **Record** which tests fail, several times each.
3. **Compare.** Same failures means your tests can't tell those problems apart.
4. **Choose** the cheapest tests that can, and confirm the choice on fresh runs.

Try the engine on made-up sample data:
```
pip install -e ".[dev]"
python -m prism report examples/sample_runs.json
```

**Status:** the engine works. The agent swarm and the screen are not built yet, so there
are no real results. The sample numbers are invented.

**Limits:** one break at a time, only the breaks we thought of, and a small number of
repeats can still mislead. The selection is greedy, so it is not always the cheapest set.
