# Email assistant, healthy runs

40 runs of [LangChain's open-source email assistant](https://github.com/langchain-ai/agents-from-scratch)
at commit 20e9448, on 25 December 2026. Nothing was broken on purpose. The full
Prism experiment was not run, because the agent was not steady enough to judge breaks against.

| Healthy runs that failed | No reasoning | Low reasoning |
|---|---|---|
| Email 4 | 4 of 10 | 8 of 10 |
| Email 15 | 0 of 10 | 7 of 10 |

A run counts as failed when either of the project's own tests fails. Both tests agreed on every run.
A shorter trial just before these, with no reasoning, had 1 failure in 4 runs.

## Why they failed

- **Email 4, no reasoning:** all 4 failed runs used the project's question tool first. Nobody answers it,
  so the agent emailed to ask for a time instead of booking. Three of them also treated
  January 1, 2027 as a Thursday. It is a Friday. The AI grader still marked that step as done.
- **Email 4, low reasoning:** all 8 failed runs were sorted as "ignore", so no reply was written.
- **Email 15, low reasoning:** all 7 failed runs offered several times instead of booking one. The
  project's instructions ask for several options when an email proposes no times, while its test
  requires a booked meeting.

## Limits

- The project uses `gpt-4.1` and `gpt-4o`. We used `gpt-6-luna` for the agent and the grader and did
  not test the original models.
- Between the two sets, our code also changed which OpenAI API the sorting and grading steps use.
  That could explain part of the difference.
- Two emails, chosen because they use all three tools.

Logs: [no reasoning](healthy-none.txt), [low reasoning](healthy-low.txt). The emails are the project's
made-up examples, used under its MIT license, Copyright (c) 2026 LangChain, Inc.
