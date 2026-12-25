# Prism: rules for every AI tool working here

**What this is:** we break an AI agent system on purpose, record which tests notice,
and report which problems those tests cannot tell apart. Then we pick the
cheapest tests that can.

## Where things are
`CONTRIBUTING.md` lists the folders and the setup. The look is decided: see `design/`.

## Rules
1. `CONTRACT.md` is the only link between the parts. Do not change it without asking the maintainer.
2. The engine in `src/prism/` stays general: no agent, eval or server words in its logic.
3. **Every claim shows its evidence.** Never display or print a conclusion without the
   run counts behind it.
4. Never hard-code, tune or invent results. Simulated data must always say it is simulated.
5. **Start from the developer's problem, not ours.** "You won't know what to fix", not "4 pairs confused".
   Plain words. Say "tests can't tell these apart", not "non-isolable fault signatures".
6. Never commit API keys. Ask the maintainer before any run that costs money.
7. Finished means: tests pass, and you ran it yourself and looked at the output.

## Commands
```
pip install -e ".[dev]"
python -m pytest
python -m prism check  examples/sample_runs.json
python -m prism report examples/sample_runs.json -o examples/sample_report.json
python -m prism advise results/runs.json --have final_correct,follows_format,cites_source,answer_nonempty
```
