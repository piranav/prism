> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Claude Agent SDK library example

The agent uses `claude-haiku-5-5` with up to eight turns and two read-only
Python tools. Both tools look up invented records in local dictionaries.
The turn limit leaves room for two retries per tool and a final answer.

Install Claude Code, then run these commands from the repository root. Choose
your Claude.ai plan when signing in.

```sh
python -m pip install -e . claude-agent-sdk
unset ANTHROPIC_API_KEY
claude auth login
claude auth status --text
```

The example verifies the saved Claude.ai sign-in and stops if
`ANTHROPIC_API_KEY` is set. The runs draw from your Claude plan's usage limits.
[Claude Code sign-in](https://code.claude.com/docs/en/authentication) ·
[Claude Agent SDK plan usage](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

Start with four healthy runs, two per question. The script prints every answer
and the result of the answer test and each step check.

```sh
python agents/claude_live/healthy.py
```

If the healthy answers pass, run the fault experiment. Prism shows the plan
and asks before starting.

```sh
prism run agents/claude_live/prism_checks.py --max-runs 72 --out .prism/claude-live
```
