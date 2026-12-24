"""Keep only the answer checks from an existing Prism runs file."""
import argparse
import json
import sys
from pathlib import Path

from .run import atomic_output
from .signals import TEST_GROUPS


def answer_only(data):
    if data["version"] != 1 or data["source"] not in ("simulated", "recorded"):
        raise ValueError("Expected a version 1 Prism runs file.")
    keep = {signal.id for signal in TEST_GROUPS["answer"]}
    signals = [signal for signal in data["signals"] if signal["id"] in keep]
    if len(signals) != len(keep) or {signal["id"] for signal in signals} != keep:
        raise ValueError("The input must contain all four answer checks.")

    runs = []
    for row in data["runs"]:
        fired = {signal: failed for signal, failed in row["fired"].items() if signal in keep}
        if fired.keys() != keep:
            raise ValueError("A run is missing one or more answer check results.")
        filtered = {**row, "fired": fired}
        if "evidence" in row:
            filtered["evidence"] = {
                signal: reason for signal, reason in row["evidence"].items() if signal in keep
            }
        runs.append(filtered)

    return {**data, "signals": signals, "runs": runs}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="existing runs file with all checks")
    parser.add_argument("--out", type=Path, required=True, help="destination for the answer-only runs")
    args = parser.parse_args(argv)
    try:
        data = answer_only(json.loads(args.input.read_text(encoding="utf-8")))
        with atomic_output(args.out) as output:
            json.dump(data, output, indent=2)
            output.write("\n")
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Could not make answer-only runs: {error}", file=sys.stderr)
        return 1

    print(f"Wrote {len(data['runs'])} {data['source']} runs with only the answer checks to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
