> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# OpenAI Agents SDK adapter

Install `openai-agents` alongside Prism in the experiment's environment.
The adapter was tested with version 0.30.0. Register your existing starting
agent in one line. Keep your existing case and check registrations.

```python
from prism.sdk.openai_agents import agent

agent(my_starting_agent)
```

Prism instruments each agent's model turns in `Runner.run` and the input
delivered to a receiving agent after a handoff. A handoff from Planner to
Researcher appears as `handoff Planner -> Researcher`. The adapter uses
copies of your agents and respects the configured model provider. For
custom handoff callbacks with additional reachable agents, pass those agents
as `additional_agents=[...]` so their steps are included in the budget.

Run the included fake-model example from the repository root.

```sh
python -m pip install -e . openai-agents
prism run agents/openai_sdk_demo/prism_checks.py --yes --repeats 1 --max-runs 52 --out .prism/openai-sdk
prism check .prism/openai-sdk/runs.json
```

The example registers `source="simulated"`, which also disables SDK trace
export for the call. The fake model returns local replies and handoff calls
without a key. Use the installed `prism` command so this repository's
separate `agents/` package does not shadow the OpenAI Agents SDK package.

[OpenAI Agents SDK model interface](https://openai.github.io/openai-agents-python/ref/models/interface/) ·
[Lifecycle hooks](https://openai.github.io/openai-agents-python/ref/lifecycle/) ·
[Handoffs](https://openai.github.io/openai-agents-python/handoffs/)
