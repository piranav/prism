> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Email assistant

This example runs the [LangChain email assistant at commit 20e9448](https://github.com/langchain-ai/agents-from-scratch/tree/20e94486a11e1dd94ddc601d63b0395a275fc592).
It uses emails 4 and 15 from that checkout. Both cases expect a calendar
availability lookup, a meeting to be scheduled, an email to be written, and
a `Done` call. The project's default tools produce local placeholder results.

The upstream project uses **gpt-4.1** for its assistant and **gpt-4o** for its
response grader. Both models shut down on January 14, 2027, and OpenAI lists
**gpt-6-luna** as the replacement for both. This example uses it through the
Responses API with API retries disabled. LangSmith tracing and logging are
disabled. [OpenAI API deprecations](https://developers.openai.com/api/docs/deprecations)

## Setup

From the Prism root, use a Python 3.11 or newer environment.

```sh
python -m pip install -e .
sh examples/email_assistant/setup.sh
```

Setup checks out the pinned revision in the ignored
`examples/email_assistant/_upstream/` directory and installs the dependencies.
Set `OPENAI_API_KEY` in your environment using your usual secret manager.

## Healthy runs

```sh
python examples/email_assistant/healthy.py
```

This runs each email twice by default. Use `--runs 4` for four runs per email
and `--effort low` to change the reasoning effort from its default of `none`.
The script prints the tool results, the outcome of every test and check, and
a table of failures per email. The upstream tool-call test and upstream AI grader read the
same run. Prism also checks that each of the three action tools returned its
usual result.

## Full run

```sh
prism run examples/email_assistant/prism_checks.py --max-runs 360 --out .prism/email_assistant
```

Set `PRISM_EMAIL_EFFORT=low` before the full command to use low reasoning
effort for the agent and grader. The default is `none`. Use the same effort
when resuming, because Prism saves it in the checkpoint.

The example prints the upper bound before starting. With two repeats for each
case in each phase, the ceiling is 360 agent runs and 4,680 model calls.
Each agent run can make up to 12 agent model calls and one grading call.
Both commands use the OpenAI API and can incur charges.
