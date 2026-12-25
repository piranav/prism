> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Research swarm

Run the offline simulation from the repository root.

```sh
python -m agents.run --source fake --repeats 5 --tests all --out runs.json
python -m prism check runs.json
```

Every check has a fixed cost of 1. Use `--tests answer` for just
`final_correct`, `follows_format`, `cites_source`, and `answer_nonempty`.

To build an answer-only file from an existing full runs file, use this command.
It keeps the original traces and recorded answers and makes zero model calls.

```sh
python -m agents.answer_only runs.json --out answer-runs.json
```

Re-score a saved swarm file after changing the checks. This keeps the file's
selected checks, run metadata, and original traces and makes zero model calls.

```sh
python -m agents.rescore runs.json --out rescored-runs.json
```

## Healthy diagnostics

Use `--healthy-only` to run the healthy system in both phases. The runner prints
a failure count for each selected check and the saved writer reply for every
failure.

```sh
python -m agents.run --healthy-only --repeats 5 --out healthy-runs.json
```

OpenAI healthy diagnostics still require `--max-calls`. Plan six calls per
repeat for three steps in each of the two phases. Retries count against the cap.
Keep `--healthy-only` when resuming a healthy diagnostic checkpoint. The saved
diagnostic file contains one condition. Prism's comparison report requires at
least two conditions.

## Simulated slips

Each step has a fixed 5% chance of slipping. These rates are simulation
settings, chosen before evaluating the checks. The planner can leave out one
topic, the researcher can leave out one matching note, and the writer can omit
bullet formatting. The fake model draws all three decisions from the run seed
before seeing any inputs. Each condition gets the same decisions for a given
phase and repeat.

## OpenAI runs

Use `--source openai` with `OPENAI_API_KEY` in the environment and an explicit
`--max-calls`. The default model is `gpt-6-luna`. Use `--model` to select
another Chat Completions model that accepts JSON output. Reasoning models must
support `reasoning_effort: "none"` so the 512-token completion limit is available
for the reply. The GPT-4o and GPT-4.1 families already run without a reasoning
step. [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) ·
[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)

The runner prints the remaining calls planned before retries. It retries a
malformed reply once if the budget allows. Transport errors, refusals, and a
second malformed reply stop the run.

OpenAI runs save finished records and reserve each attempted call in
`<out>.checkpoint.jsonl`. After a stop, rerun with the same output path, model,
repeats, and test group, adding `--resume`. The checkpoint verifies the model,
request settings, and exact prompts before resuming. The call limit applies
across invocations, and you can raise it when resuming. The runner skips
finished records and starts any unfinished record from its first step. Calls
reserved before an interruption still count. Use a different output path to
start a separate experiment.

The runner prints the provider-reported input and output token totals,
including retries and earlier invocations. The summary shows how many
reserved calls lack a usage report. Offline simulations report zero API tokens.
