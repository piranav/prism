# Live Claude result

72 runs of `agents/claude_live` on 24 December 2026, with `claude-haiku-5-5`
through the Claude Agent SDK.

- Healthy: the answer test passed 8 of 8 runs.
- Broken: the answer test noticed all 8 breaks, in 64 of 64 runs.
- The answer test could not tell a search problem from a page-reading problem.
- Adding `search_found_right_page` tells all 16 of those pairs apart,
  confirmed on fresh runs.

## Limits

One small agent, one model and two questions. We wrote the agent and chose the
breaks. The agent is told to retry a failed tool up to twice. Its answers often
said which step failed, so a person reading them could often find the problem
without Prism.

`runs.json` holds every run. Rebuild the advice with `prism advise`.
