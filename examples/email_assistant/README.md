> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Email assistant

This example runs the [LangChain email assistant at commit 20e9448](https://github.com/langchain-ai/agents-from-scratch/tree/20e94486a11e1dd94ddc601d63b0395a275fc592).
It uses emails 4 and 15 from that checkout. Both cases expect a calendar
availability lookup, a meeting to be scheduled, an email to be written, and
a `Done` call. The project's default tools produce local placeholder results.

The upstream project uses **gpt-4.1** for its assistant and **gpt-4o** for its
response grader. This example uses **gpt-6-luna** for both, with API retries
disabled. LangSmith tracing and logging are disabled.

## Setup

From the Prism root, use a Python 3.11 or newer environment.

```sh
python -m pip install -e .
./examples/email_assistant/setup.sh
```

Setup checks out the pinned revision in the ignored
`examples/email_assistant/_upstream/` directory and installs the dependencies.
Set `OPENAI_API_KEY` in your environment using your usual secret manager.

## Healthy runs

```sh
python examples/email_assistant/healthy.py
```

This runs each email twice and prints the tool results and the outcome of every
test and check. The upstream tool-call test and upstream AI grader read the
same run. Prism also checks that each of the three action tools returned its
usual result.

## Full run

```sh
prism run examples/email_assistant/prism_checks.py --max-runs 360 --out .prism/email_assistant
```

The example prints the upper bound before starting. With two repeats for each
case in each phase, the ceiling is 360 agent runs and 4,680 model calls.
Each agent run can make up to 12 agent model calls and one grading call.
Both commands use the OpenAI API and can incur charges.
