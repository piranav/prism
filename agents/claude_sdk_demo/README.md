> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# Claude Agent SDK adapter

Install `claude-agent-sdk` alongside Prism. The adapter was tested with
version 0.2.205. Register the options you already pass to a one-shot Claude
query in your checks file.

```python
from prism.sdk.claude_agents import agent

agent(my_claude_options)
```

The `Claude query` step records the whole SDK query, including any turns the
SDK uses to reach its final result. Prism skips it when choosing fault targets.
To make Python-hosted MCP tools faultable, register
their SDK tool objects with `agent(my_claude_options, tools={"library": [lookup]})`.
In this example, `tool mcp__library__lookup` is a separate step and Prism records
the link from the query to the tool. Existing external MCP servers and native
Claude Code tools still run through the SDK. Faults on those tools require a
Python-hosted handler registered with Prism.

From the repository root, run the integration test to try the bundled Claude
CLI against a fake local Messages endpoint.

```sh
python -m pip install -e ".[dev]" claude-agent-sdk
python -m pytest -q agents/test_claude_adapter.py
```

The test sets `ANTHROPIC_BASE_URL` to its loopback server, isolates the CLI
configuration, and uses a fixture token. The test configuration requires a
loopback URL and starts with no real API key.

[Claude Agent SDK Python reference](https://code.claude.com/docs/en/agent-sdk/python) ·
[Claude Agent SDK custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools)
