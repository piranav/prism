"""Run both Claude library cases twice without injecting faults."""

import asyncio
import sys

from library_agent import register

from prism.sdk.api import registration
from prism.sdk.runner import capture, render, score
from prism.sdk.tracing import keep_substitutes_until_exit


async def run_healthy(experiment):
    cases = experiment.cases * 2
    passed = 0
    print(f"Running {len(cases)} healthy {experiment.source} agent runs.", flush=True)
    for number, case in enumerate(cases, 1):
        run = await capture(experiment.agent, case, declared=experiment.steps)
        fired, evidence = await score(run, experiment.signals)
        passed += run.error is None and not any(fired.values())
        print(f"Run {number}/{len(cases)}. {case.input}")
        print(f"  Answer: {render(run.output)}")
        for signal in experiment.signals:
            if fired[signal.id]:
                print(f"  FAIL {signal.id}. {evidence[signal.id]}")
            else:
                print(f"  PASS {signal.id}")
    print(f"{passed}/{len(cases)} healthy {experiment.source} runs passed all tests and checks.")
    return 0 if passed == len(cases) else 1


def main(*, source="recorded"):
    try:
        with registration() as experiment:
            register(source=source)
        experiment.validate()
        keep_substitutes_until_exit()
        return asyncio.run(run_healthy(experiment))
    except (ValueError, ImportError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
