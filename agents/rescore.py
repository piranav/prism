"""Re-score saved Prism swarm traces with the current checks."""
import argparse
import json
import sys
from pathlib import Path

from .run import CASES, atomic_output
from .signals import SIGNALS, evaluate


def rescore(data):
    if data["version"] != 1 or data["source"] not in ("simulated", "recorded"):
        raise ValueError("Expected a version 1 Prism runs file.")

    current_signals = {signal.id: signal for signal in SIGNALS}
    signals = []
    for entry in data["signals"]:
        signal = current_signals.get(entry["id"])
        if signal is None:
            raise ValueError(f"No current check named {entry['id']!r}.")
        signals.append(signal)
    if not signals:
        raise ValueError("The input has no checks to re-score.")

    cases = {question.text: (question, facts) for question, facts in CASES}
    runs = []
    for index, row in enumerate(data["runs"], start=1):
        try:
            trace = row["trace"]
            planner = next(step for step in trace if step["component"] == "planner")
            question, facts = cases[planner["input"]["question"]]
            fired, evidence = evaluate(question, facts, trace, signals)
        except StopIteration as error:
            raise ValueError(f"Run {index} has no saved planner step.") from error
        except (KeyError, TypeError, AttributeError) as error:
            raise ValueError(f"Run {index} has an incomplete or unknown trace: {error}") from error
        runs.append({**row, "fired": fired, "evidence": evidence})

    return {**data, "signals": [signal.metadata() for signal in signals], "runs": runs}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="existing Prism runs file with saved traces")
    parser.add_argument("--out", type=Path, required=True, help="destination for the re-scored runs")
    args = parser.parse_args(argv)
    try:
        data = rescore(json.loads(args.input.read_text(encoding="utf-8")))
        with atomic_output(args.out) as output:
            json.dump(data, output, indent=2)
            output.write("\n")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Could not re-score runs: {error}", file=sys.stderr)
        return 1

    print(f"Re-scored {len(data['runs'])} {data['source']} runs to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
