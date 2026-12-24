# Research swarm

Run the offline simulation from the repository root.

```sh
python -m agents.run --source fake --repeats 5 --tests all --out runs.json
python -m prism check runs.json
```

Every check has a fixed cost of 1. Use `--tests answer` for just
`final_correct`, `follows_format`, `cites_source`, and `answer_nonempty`.

## Simulated slips

Each step has a fixed 5% chance of slipping. These rates are simulation
settings, chosen before evaluating the checks. The planner can leave out one
topic, the researcher can leave out one matching note, and the writer can omit
bullet formatting. The fake model draws all three decisions from the run seed
before seeing any inputs. Each condition gets the same decisions for a given
phase and repeat.

## OpenAI runs

Use `--source openai` with `OPENAI_API_KEY` in the environment and an explicit
`--max-calls`. The runner prints the remaining calls planned before retries.
It retries a malformed reply once if the budget allows. Transport errors,
refusals, and a second malformed reply stop the run.

OpenAI runs save finished records and reserve each attempted call in
`<out>.checkpoint.jsonl`. After a stop, rerun with the same output path,
repeats, and test group, adding `--resume`. The call limit applies across
invocations, and you can raise it when resuming. The runner skips finished
records and starts any unfinished record from its first step. Calls reserved
before an interruption still count. Use a different output path to start a
separate experiment.
