> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Three-step offline agent

Run this from the repository root after installing Prism.

```sh
prism run examples/swarm/prism_checks.py --yes --max-runs 110
prism check .prism/runs.json
```

The planner, researcher, and writer answer two questions from a dictionary. The
existing test looks for expected facts in the writer's answer. Prism runs
104 simulated agent calls with the default repeat count. The limit of 110 also
allows up to six interrupted attempts. Add `--resume` to continue after a stop
with the same settings. Use `prism open` to view the completed report locally
after building the UI.
