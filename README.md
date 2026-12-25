<p align="center"><img src="docs/logo.svg" alt="Prism. Know what broke, not just that something did." width="100%"></p>

<p align="center">
<a href="https://github.com/piranav/prism/actions/workflows/ci.yml"><img src="https://github.com/piranav/prism/actions/workflows/ci.yml/badge.svg" alt="Tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0A0A0B" alt="MIT license"></a>
<img src="https://img.shields.io/badge/python-3.10%2B-0A0A0B" alt="Python 3.10 or newer">
</p>

**Your AI tests can say something broke. Can they say what?**

Prism breaks your AI agent on purpose and records which tests notice. Then it shows you:

- **Can't tell apart:** different problems that fail the same tests.
- **Missed:** problems no test notices.
- **The check to add,** and what to fix when it fails or passes.

![How it works. Break the agent in two ways, see that the tests fail the same way for both, then add one check that tells them apart.](docs/how-it-works.svg)

## A real example

An AI research team of three agents, tested on `gpt-6-luna`. Two different problems gave the same answer and failed the same tests. One added check tells them apart.

![The Prism report. The search found nothing, or the facts were found and then lost. Both give the answer "The information is unavailable".](docs/issues.png)

> [!WARNING]
> Prism runs your agent many times and breaks it on purpose. **Any real emails, payments or
> database changes will happen each time.** Use test accounts, or mark the step with
> `live=False`. Prism prints the maximum number of runs before it starts.

## Set up

You need Python 3.10+, Node.js 20+ and git. No API key is needed for the first run.

```sh
git clone https://github.com/piranav/prism.git
cd prism
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e .
cd web && npm ci && npm run build && cd ..
```

**See the real result above:**

```sh
prism open --out results
```

**Run Prism yourself,** on a small example with no AI model and no cost:

```sh
prism run examples/quickstart/prism_checks.py --yes
prism open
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

`prism run` asks before it starts. If it stops, add `--resume` to continue without repeating finished runs. If your own tests already fail on a healthy agent, Prism stops before breaking anything and shows you which one.

## Works with your agent SDK

Prism finds the steps for you.

| SDK | Install | What Prism can break | Tried with a real model |
|---|---|---|---|
| [OpenAI Agents SDK](agents/openai_sdk_demo) | `pip install -e ".[openai]"` | Model turns, tools, handoffs | Not yet |
| [LangChain and LangGraph](agents/langchain_demo) | `pip install -e ".[langchain]"` | Models, tools, graph nodes | Healthy runs only |
| [Claude Agent SDK](agents/claude_sdk_demo) | `pip install -e ".[claude]"` | Your Python tools | Yes |
| [Any Python function](examples/quickstart) | Nothing extra | Anything marked with `@prism.step` | Not yet |

All four are tested offline with fake models.

## Results so far

| | Research team | Claude library agent |
|---|---|---|
| Model | `gpt-6-luna` | `claude-haiku-5-5` |
| Runs | 280 | 72 |
| Breaks noticed by the final-answer tests | 6 of 6 | 8 of 8 |
| Pairs of breaks those tests told apart | 11 of 15 | 0 of 28 |
| After adding the suggested checks | 15 of 15 | 16 of 28 |

The final-answer tests noticed every break in both agents, but often couldn't say which one it was. The 12 pairs left in the Claude agent are breaks inside the same tool, so you already know where to look. Data: [research team](results), [Claude agent](results/claude).

### Trying it on someone else's agent

We pointed Prism at [LangChain's open-source email assistant](https://github.com/langchain-ai/agents-from-scratch), running on OpenAI's `gpt-6-luna`. It reads an email, checks a calendar, books a meeting and replies. Its calendar and email tools are fake, so nothing real was sent.

**It failed its own tests before we broke anything:**

| Healthy runs that failed | No reasoning | Low reasoning |
|---|---|---|
| Email 4, a client asks for a call | 4 of 10 | 8 of 10 |
| Email 15, a team wants to meet | 0 of 10 | 7 of 10 |

- With low reasoning, it marked the client's email as safe to ignore 8 times.
- Three times it treated January 1, 2027 as a Thursday. It's a Friday, and no test pointed to that.

You can't judge a break against tests that already fail, so we stopped there. Prism now checks for this first. The project was written for `gpt-4.1`, which we didn't test, so this doesn't show that the project is broken on its own model. [Full logs and details](results/email_assistant), [the example](examples/email_assistant).

## Limits

- We built both agents in the results table and chose the breaks. Prism is not yet proven on someone else's project.
- Each result covers one small agent, one model and a few questions.
- The research team was tested with an earlier runner, before the SDK existed.
- Prism tries one break at a time, and only the kinds it knows about.
- It picks checks step by step, so its set may not be the cheapest possible.
- It only suggests checks whose benefit held up on a second, fresh set of runs.

## Contributing

Bug reports, new SDK adapters and real agents to try are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). The file formats are in [CONTRACT.md](CONTRACT.md).

## License

[MIT](LICENSE)
