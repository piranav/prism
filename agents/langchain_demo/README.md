> **Safety warning:** Prism will run your agent up to **N** times and break it on purpose. Any real emails, payments or database changes will happen each time. Use test accounts.
> **N** is the upper bound printed before the run.

# LangChain and LangGraph adapter

The adapter was tested with `langchain-core` 1.9.6 and `langgraph` 1.3.6.
Install both in the experiment environment. Register a compiled graph,
LangChain runnable, or callable in one line in your Prism checks file.

```python
from prism.sdk.langchain import agent

agent(my_graph)
```

The default graph input contains one user message. For a graph with a custom
state schema, pass `input_map` and `output_map` to the same registration call.
Prism records graph nodes, chat-model invocations, and tool calls. A node named
`research` appears as `node research`. Model and tool steps use their
configured names, such as `model library reply` and `tool lookup_fact`.
When a node only wraps one model or tool call in every healthy execution,
Prism records the nesting and targets the inner step.
Pass models or tools your workflow resolves dynamically as `resources=[...]`
so their steps are counted in the budget before execution. The adapter
copies compiled nodes for the experiment and bypasses their caches so the
faulted code can run. It instruments ordinary invocations and leaves
streaming outside this integration.

Run the fake model and local tool example from the repository root.

```sh
python -m pip install -e . langchain-core langgraph
prism run agents/langchain_demo/prism_checks.py --yes --repeats 1 --max-runs 68 --out .prism/langchain
prism check .prism/langchain/runs.json
```

The offline `create_agent` fixture uses one fake model and one local tool.
Install `langchain` to run that fixture.

```sh
prism run agents/langchain_demo/create_agent_checks.py --yes --repeats 1 --out .prism/create-agent
prism check .prism/create-agent/runs.json
```

[LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) ·
[LangChain chat models](https://reference.langchain.com/python/langchain-core/language_models/chat_models/BaseChatModel) ·
[LangChain tools](https://reference.langchain.com/python/langchain-core/tools/base/BaseTool)
