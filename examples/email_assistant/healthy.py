"""Run the two upstream emails with no injected faults."""

import argparse
import asyncio
import sys
from collections import Counter

from harness import DEFAULT_EFFORT, DEFAULT_REPEATS, EFFORTS, print_full_budget, register
from prism.sdk.api import registration
from prism.sdk.cli import positive_int
from prism.sdk.runner import capture, score
from prism.sdk.tracing import keep_substitutes_until_exit


async def run_healthy(experiment, runs):
    cases = experiment.cases * runs
    failures = {case.input: Counter() for case in experiment.cases}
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
            failures[case.input][name] += failed
            print(f"  FAIL {name}. {evidence[name]}" if failed else f"  PASS {name}")
    print(f"{passed}/{len(cases)} healthy {experiment.source} runs passed all tests and checks.")
    print(f"\n{'Email':<15} {'Test':<32} Times failed")
    for email, counts in failures.items():
        for name, count in counts.items():
            print(f"{email:<15} {name:<32} {count}/{runs}")
    return 0 if passed == len(cases) else 1


def main(argv=None, *, configure=register):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=positive_int, default=DEFAULT_REPEATS, help="runs per email (default: 2)")
    parser.add_argument("--effort", choices=EFFORTS, default=DEFAULT_EFFORT, help="reasoning effort (default: none)")
    args = parser.parse_args(argv)
    try:
        with registration() as experiment:
            configure(effort=args.effort)
            print_full_budget()
        experiment.validate()
        keep_substitutes_until_exit()
        return asyncio.run(run_healthy(experiment, args.runs))
    except (ImportError, ValueError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
