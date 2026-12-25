# Contributing to Prism

## Set up

```sh
git clone https://github.com/piranav/prism.git
cd prism
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev,openai,langchain,claude]"
cd web && npm ci && cd ..
```

## Run the tests

```sh
python -m pytest          # takes a few minutes
cd web && npm test
```

The tests use fake models. They need no API key and cost nothing. Tests for an SDK you haven't installed are skipped.

## Where things are

| Folder | What it does |
|---|---|
| `src/prism/` | The engine. Turns runs into advice. It knows nothing about any agent or SDK. |
| `src/prism/sdk/` | Runs and breaks agents. SDK adapters live here. |
| `web/` | The report you open with `prism open`. |
| `agents/`, `examples/` | Demos and agents to try. |
| `results/` | Saved results from real models. |
| `CONTRACT.md` | The file formats that connect these parts. |

## Rules

1. Every claim shows the run counts behind it.
2. Simulated data always says it's simulated. Never tune or invent a result.
3. Never commit an API key.
4. Tests must not call a paid model.
5. Use plain words, and start from the developer's problem.

## Adding an SDK adapter

Look at `src/prism/sdk/langchain.py`. An adapter gives each model turn and tool a step name, then registers the agent. Please include a demo and a test that use a fake model.
