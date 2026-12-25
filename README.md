# Prism

**Your AI tests can say something broke. Can they say what?**

![Two different failures give the same answer. One added check tells them apart.](docs/issues.png)

Prism breaks your AI agent on purpose and records which tests notice. Then it shows you:

- **Can't tell apart:** different problems that fail the same tests.
- **Missed:** problems no test notices.
- **The check to add,** and what to fix when it fails or passes.

> **Safety warning:** Prism runs your agent many times and breaks it on purpose. Any real
> emails, payments or database changes will happen each time. Use test accounts, or mark
> the step with `live=False`. Prism prints the maximum number of runs before it starts.

## See a real result

You need Python 3.10+ and Node.js 20+.

```sh
python -m pip install -e .
cd web && npm ci && npm run build && cd ..
prism open --out results
```

## Use it on your agent

```python
import prism

@prism.step("search")
def search(question): ...

@prism.step("write")
def write(notes): ...

def my_agent(question):
    return write(search(question))

prism.agent(my_agent)
prism.case("When does the library open?", expected={"answer": "9 a.m."})
prism.case("How many study rooms are there?", expected={"answer": "4"})

@prism.test                      # a test you already have
def answer_is_right(run):
    assert run.expected["answer"] in run.output

@prism.check(step="search")      # a check you could add
def search_found_something(run):
    assert run.step("search").output
```

```sh
prism run my_checks.py
prism open
```

Already using an agent SDK? Prism finds the steps for you.

| SDK | What Prism can break | Tried with a real model |
|---|---|---|
| [OpenAI Agents SDK](agents/openai_sdk_demo) | Model turns, handoffs (not tools yet) | Not yet |
| [LangChain and LangGraph](agents/langchain_demo) | Models, tools, graph nodes | Not yet |
| [Claude Agent SDK](agents/claude_sdk_demo) | Your Python tools | Yes |
| [Any Python function](examples/quickstart) | Anything marked with `@prism.step` | Not yet |

## Real results

| | Research swarm | Claude library agent |
|---|---|---|
| Model | `gpt-6-luna` | `claude-haiku-5-5` |
| Runs | 280 | 72 |
| Breaks noticed by the final-answer tests | 6 of 6 | 8 of 8 |
| Pairs of breaks those tests told apart | 11 of 15 | 0 of 28 |
| After adding the suggested checks | 15 of 15 | 16 of 28 |

The final-answer tests noticed every break in both agents, but often couldn't say which one
it was. The 12 pairs left in the Claude agent are breaks inside the same tool, so you
already know where to look. Data: [research swarm](results), [Claude agent](results/claude).

## Limits

- The research swarm was tested with an earlier runner, before the SDK existed.
- We built both agents and chose the breaks. Prism is not yet proven on someone else's project.
- Each result covers one small agent, one model and a few questions.
- Prism tries one break at a time, and only the kinds it knows about.
- It picks checks step by step, so its set may not be the cheapest possible.
- It only suggests checks whose benefit held up on a second, fresh set of runs.

## License

[MIT](LICENSE)
