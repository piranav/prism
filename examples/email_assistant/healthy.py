"""Run the two upstream emails twice each with no injected faults."""

import asyncio
import sys

from harness import print_full_budget, register
from prism.sdk.api import registration
from prism.sdk.runner import capture, score
from prism.sdk.tracing import keep_substitutes_until_exit


async def run_healthy(experiment):
    cases = experiment.cases * 2
    passed = 0
    print(f"Running {len(cases)} healthy {experiment.source} email assistant runs.")
    for number, case in enumerate(cases, 1):
        run = await capture(experiment.agent, case, declared=experiment.steps)
        fired, evidence = await score(run, experiment.signals)
        passed += run.error is None and not any(fired.values())
        print(f"Run {number}/{len(cases)}. {case.input}")
        if run.error is not None:
            print(f"  Agent error: {run.error}")
        else:
            for message in run.output.get("messages", ()):
                if message.type == "tool":
                    print(f"  {message.content}")
        for name, failed in fired.items():
            print(f"  FAIL {name}. {evidence[name]}" if failed else f"  PASS {name}")
    print(f"{passed}/{len(cases)} healthy {experiment.source} runs passed all tests and checks.")
    return 0 if passed == len(cases) else 1


def main(*, configure=register):
    try:
        with registration() as experiment:
            configure()
            print_full_budget()
        experiment.validate()
        keep_substitutes_until_exit()
        return asyncio.run(run_healthy(experiment))
    except (ImportError, ValueError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
