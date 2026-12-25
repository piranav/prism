"""Command-line entry point for the Prism SDK and existing engine commands."""

import argparse
import asyncio
import json
import sys
from math import isfinite
from pathlib import Path
from tempfile import TemporaryDirectory

from prism.__main__ import main as engine_main
from prism.advice import advise
from prism.report import build
from prism.show import print_advice

from .journal import open_journal
from .runner import RunStopped, healthy_count, planned_ceiling, run_experiment
from .settings import configuration
from .tracing import keep_substitutes_until_exit
from .viewer import serve
from .worker import DEFAULT_MAX_STEPS, DEFAULT_TIMEOUT, SupervisedRuns, load_experiment


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("Use an integer greater than zero.")
    return number


def positive_seconds(value):
    seconds = float(value)
    if not isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("Use a finite number of seconds greater than zero.")
    return seconds


def confirm_plan(healthy, ceiling, limit, yes, *, attempts=0, completed=0):
    minimum = attempts + max(0, healthy - completed)
    if ceiling is None:
        total = "Total unknown because no steps are declared."
        needed = minimum
    else:
        needed = attempts + max(0, ceiling - completed)
        total = f"At most {needed} agent runs total."
    upcoming = max(0, (limit if ceiling is None else needed) - attempts)
    print(f"Prism will run your agent up to {upcoming} times and break it on purpose. "
          "Any real emails, payments or database changes will happen each time. Use test accounts.", flush=True)
    print(f"{total} {healthy} healthy runs planned, {completed} runs already finished, limit {limit}. "
          "Agent runs may cost money.", flush=True)
    if needed > limit:
        raise RunStopped(f"The plan needs {needed} agent runs. --max-runs allows {limit}.")
    if yes:
        return
    try:
        accepted = input("Start these agent runs? [y/N] ").strip().lower()
    except EOFError:
        accepted = ""
    if accepted not in ("y", "yes"):
        raise RunStopped(f"Stopped after {completed} completed agent runs.")


def write_results(directory, runs, advice, report):
    with TemporaryDirectory(dir=directory) as temporary:
        for name, data in (("runs.json", runs), ("advice.json", advice), ("report.json", report)):
            path = Path(temporary) / name
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        for path in Path(temporary).iterdir():
            path.replace(directory / path.name)


def run_command(args):
    path = args.configuration.resolve()
    healthy_repeats = args.repeats if args.healthy_repeats is None else args.healthy_repeats
    sys.path.insert(0, str(path.parent))
    try:
        experiment = load_experiment(path)
        settings = configuration(experiment, path, args.repeats, healthy_repeats, args.max_runs, args.max_steps, args.timeout)
        print(f"Source: {experiment.source}.")
        healthy = healthy_count(experiment, healthy_repeats)
        ceiling = planned_ceiling(experiment, args.repeats, healthy_repeats)
        checkpoint = args.out / "checkpoint.jsonl"
        confirmed = not args.resume and not checkpoint.exists()
        if confirmed:
            confirm_plan(healthy, ceiling, args.max_runs, args.yes)
        if not args.resume:
            args.out.mkdir(parents=True, exist_ok=True)

        with open_journal(checkpoint, args.resume) as journal:
            journal.check_mode(checkpoint, settings, resume=args.resume, restart=args.restart)
            if not confirmed:
                confirm_plan(healthy, ceiling, args.max_runs, args.yes,
                             attempts=journal.attempts if args.resume else 0,
                             completed=len(journal.finished) if args.resume else 0)
            if not args.resume:
                journal.reset(settings)
            keep_substitutes_until_exit()
            execute = SupervisedRuns(path, args.max_steps, args.timeout)
            data = asyncio.run(run_experiment(
                experiment, args.repeats, args.max_runs, journal,
                healthy_repeats=healthy_repeats, allow_flaky=args.allow_flaky, execute=execute,
            ))
            advice = advise(data, experiment.have)
            report = build(data)
            write_results(args.out, data, advice, report)
            journal.complete()
    finally:
        sys.path.pop(0)
    print(f"Advice from {len(data['runs'])} {data['source']} agent runs.")
    print_advice(advice, None)
    print(f"Wrote runs.json, advice.json, and report.json to {args.out}.")
    print(f"Open the report with prism open --out {str(args.out)!r}.")


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments and arguments[0] in {"check", "report", "advise"}:
        engine_main(arguments)
        return 0

    parser = argparse.ArgumentParser(prog="prism")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run tests against a Python agent")
    run.add_argument("configuration", type=Path, help="Python file that registers the experiment")
    run.add_argument("--yes", action="store_true", help="skip confirmation")
    run.add_argument("--max-runs", type=positive_int, default=200, help="maximum total agent runs (default: 200)")
    run.add_argument("--max-steps", type=positive_int, default=DEFAULT_MAX_STEPS,
                     help=f"maximum step calls per agent run (default: {DEFAULT_MAX_STEPS})")
    run.add_argument("--timeout", type=positive_seconds, default=DEFAULT_TIMEOUT,
                     help=f"maximum seconds per agent run (default: {DEFAULT_TIMEOUT})")
    run.add_argument("--repeats", type=positive_int, default=2, help="runs per case, phase, and condition (default: 2)")
    run.add_argument("--healthy-repeats", type=positive_int,
                     help="healthy runs per case and phase (default: same as --repeats)")
    run.add_argument("--allow-flaky", action="store_true",
                     help="continue if an existing test fails in more than 20%% of healthy runs in a phase")
    run.add_argument("--out", type=Path, default=Path(".prism"), help="output directory (default: .prism)")
    mode = run.add_mutually_exclusive_group()
    mode.add_argument("--resume", action="store_true", help="continue a checkpoint with the original settings")
    mode.add_argument("--restart", action="store_true", help="discard the checkpoint and start fresh")
    viewer = commands.add_parser("open", help="serve a saved report on localhost")
    viewer.add_argument("--out", type=Path, default=Path(".prism"), help="directory containing result files")
    viewer.add_argument("--dist", type=Path, default=Path("web/dist"), help="built web app directory")
    viewer.add_argument("--port", type=int, default=0, help="localhost port (default: choose an available one)")
    for name in ("check", "report", "advise"):
        commands.add_parser(name, help=f"delegate to the existing Prism {name} command")
    args = parser.parse_args(arguments)
    try:
        if args.command == "open":
            serve(args.dist, args.out, args.port)
        else:
            run_command(args)
    except KeyboardInterrupt:
        return 0 if args.command == "open" else 130
    except (OSError, TypeError, ValueError, RuntimeError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1
    return 0
