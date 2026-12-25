"""Command-line entry point for the Prism SDK and existing engine commands."""

import argparse
import asyncio
import json
import runpy
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from prism.advice import advise
from prism.report import build

from .api import registration
from .runner import RunStopped, run_experiment


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("Use an integer greater than zero.")
    return number


def confirm_plan(label, count, completed, limit, yes):
    total = completed + count
    print(f"Planned agent runs {label}: {count} ({total} total, limit {limit}). Agent runs may cost money.", flush=True)
    if total > limit:
        raise RunStopped(f"The plan needs {total} agent runs. --max-runs allows {limit}.")
    if yes:
        return
    try:
        accepted = input("Start these agent runs? [y/N] ").strip().lower()
    except EOFError:
        accepted = ""
    if accepted not in ("y", "yes"):
        raise RunStopped(f"Stopped after {completed} completed agent runs.")


def write_results(directory, runs, advice, report):
    directory.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=directory) as temporary:
        for name, data in (("runs.json", runs), ("advice.json", advice), ("report.json", report)):
            path = Path(temporary) / name
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        for path in Path(temporary).iterdir():
            path.replace(directory / path.name)


def print_advice(advice, run_count):
    labels = {entry["id"]: entry["label"] for entry in advice["conditions"] + advice["signals"]}
    print(f"Advice from {run_count} {advice['source']} agent runs.")
    if not advice["mixups"]:
        print("Your existing tests noticed or told apart every comparison in those runs.")
        return
    for mixup in advice["mixups"]:
        a, b = (labels[mixup[key]] for key in ("a", "b"))
        if mixup["kind"] == "unnoticed":
            print(f"Your tests may miss this problem. {b}")
        else:
            print(f"Your tests may leave you unsure what to fix. {a} / {b}")
        for comparison in mixup["tests"]:
            print(f"  {labels[comparison['id']]} failed {format_counts(comparison)}")
        fix = mixup["fix"]
        if fix:
            print(f"  Add {labels[fix['check']]}. It failed {format_counts(fix)}")
            print(f"  If it fails, check {labels[fix['if_fails']]}")
            print(f"  If it passes, check {labels[fix['if_passes']]}")
        else:
            print("  The checks in this run could not tell these apart on fresh cases.")


def format_counts(comparison):
    counts = []
    for phase in ("select", "fresh"):
        a, b = (comparison[side][phase] for side in ("a", "b"))
        counts.append(f"{a[0]}/{a[1]} vs {b[0]}/{b[1]} in {phase}")
    return ", ".join(counts) + "."


def run_command(args):
    configuration = args.configuration.resolve()
    sys.path.insert(0, str(configuration.parent))
    try:
        with registration() as experiment:
            runpy.run_path(str(configuration))
        print(f"Source: {experiment.source}.")

        def confirm(label, count, completed):
            confirm_plan(label, count, completed, args.max_runs, args.yes)

        data = asyncio.run(run_experiment(experiment, args.repeats, confirm))
        advice = advise(data, experiment.have)
        report = build(data)
        write_results(args.out, data, advice, report)
    finally:
        sys.path.pop(0)
    print_advice(advice, len(data["runs"]))
    print(f"Wrote runs.json, advice.json, and report.json to {args.out}.")


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments and arguments[0] in {"check", "report", "advise"}:
        previous = sys.argv
        try:
            sys.argv = [previous[0], *arguments]
            runpy.run_module("prism", run_name="__main__")
        finally:
            sys.argv = previous
        return 0

    parser = argparse.ArgumentParser(prog="prism")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run tests against a Python agent")
    run.add_argument("configuration", type=Path, help="Python file that registers the experiment")
    run.add_argument("--yes", action="store_true", help="skip the confirmation prompts")
    run.add_argument("--max-runs", type=positive_int, default=100, help="maximum total agent runs (default: 100)")
    run.add_argument("--repeats", type=positive_int, default=2, help="runs per case, phase, and condition (default: 2)")
    run.add_argument("--out", type=Path, default=Path(".prism"), help="output directory (default: .prism)")
    for name in ("check", "report", "advise"):
        commands.add_parser(name, help=f"delegate to the existing Prism {name} command")
    args = parser.parse_args(arguments)
    try:
        run_command(args)
    except (OSError, ValueError, RuntimeError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1
    return 0
