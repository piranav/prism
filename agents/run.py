"""Run the local research swarm and write a Prism runs file."""
import argparse
import json
import sys
from contextlib import contextmanager
from dataclasses import asdict
from pathlib import Path
from tempfile import NamedTemporaryFile

from .breaks import CONDITIONS
from .checkpoint import open_checkpoint
from .models import (
    DEFAULT_OPENAI_MODEL, PROMPTS, MalformedReply, ProviderError,
    fake_model, openai_model, openai_settings,
)
from .signals import TEST_GROUPS, evaluate
from .swarm import COMPONENTS, DOCUMENTS, Question, read_documents, run_swarm, steps


PHASES = ("select", "fresh")
CASES = (
    (
        Question("What are the opening time and the loan period?"),
        {"opening time": "9 a.m.", "loan period": "21 days"},
    ),
    (
        Question("How many study rooms are there, and what is the renewal limit?"),
        {"study rooms": "4 rooms", "renewal limit": "2 renewals"},
    ),
    (
        Question("What is the opening time, and how many study rooms are there?"),
        {"opening time": "9 a.m.", "study rooms": "4 rooms"},
    ),
    (
        Question("What is the loan period, and what is the renewal limit?"),
        {"loan period": "21 days", "renewal limit": "2 renewals"},
    ),
)


def collect(repeats, model_for_seed, source, test_group="all", checkpoint=None, *, healthy_only=False):
    documents = read_documents(DOCUMENTS / "current")
    signals = TEST_GROUPS[test_group]
    conditions = CONDITIONS[:1] if healthy_only else CONDITIONS
    saved_runs = tuple(checkpoint.runs) if checkpoint else ()
    runs = []
    for phase_index, phase in enumerate(PHASES):
        for repeat in range(repeats):
            # Match the question and seed across conditions within each repeat.
            seed = phase_index * repeats + repeat
            question, expected_facts = CASES[seed % len(CASES)]
            for condition in conditions:
                if len(runs) < len(saved_runs):
                    saved = saved_runs[len(runs)]
                    if (saved.get("phase"), saved.get("repeat"), saved.get("condition")) != (
                        phase, repeat, condition.id
                    ):
                        raise ValueError("The OpenAI checkpoint contains a run out of order.")
                    runs.append(saved)
                    continue
                stages = condition.wrap(steps(model_for_seed(seed)))
                trace = run_swarm(question, documents, stages)
                fired, evidence = evaluate(question, expected_facts, trace, signals)
                row = {
                    "condition": condition.id,
                    "phase": phase,
                    "repeat": repeat,
                    "fired": fired,
                    "evidence": evidence,
                    "trace": trace,
                }
                if checkpoint:
                    checkpoint.record_run(row)
                runs.append(row)

    return {
        "version": 1,
        "source": source,
        "system": {
            "name": "Research swarm",
            "components": list(COMPONENTS),
            "links": [["planner", "researcher"], ["researcher", "writer"]],
        },
        "conditions": [condition.metadata() for condition in conditions],
        "signals": [signal.metadata() for signal in signals],
        "runs": runs,
    }


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


@contextmanager
def atomic_output(path):
    # Keep any previous runs file intact if the work or the write fails.
    output = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    temporary = Path(output.name)
    try:
        with output:
            yield output
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def write_runs(path, repeats, model_for_seed, source, test_group, checkpoint=None, *, healthy_only=False):
    with atomic_output(path) as output:
        data = collect(repeats, model_for_seed, source, test_group, checkpoint, healthy_only=healthy_only)
        json.dump(data, output, indent=2)
        output.write("\n")
    return data


def check_call_plan(parser, remaining_runs, used, limit):
    planned = len(COMPONENTS) * remaining_runs
    print(f"Planned OpenAI calls: {planned} before retries ({used} already counted)", flush=True)
    if limit is None or limit < used + planned:
        parser.error(f"--source openai requires --max-calls of at least {used + planned} for this run")


def tracked_openai_model(seed, settings, prompts, checkpoint, limit):
    provider = openai_model(seed, settings, prompts, checkpoint.record_usage)

    def model(stage, payload):
        for retry in (False, True):
            checkpoint.reserve_call(limit)
            try:
                return provider(stage, payload)
            except MalformedReply:
                if retry:
                    raise

    return model


def print_token_totals(input_tokens, output_tokens, unreported=0):
    missing = f" (usage unavailable for {unreported} reserved calls)" if unreported else ""
    print(f"Total tokens reported: {input_tokens} input, {output_tokens} output{missing}")


def print_healthy_summary(runs, signals, source):
    print(f"Healthy {source} runs completed: {len(runs)}")
    for signal in signals:
        failed = [row for row in runs if row["fired"][signal.id]]
        print(f"{signal.id}: {len(failed)}/{len(runs)} failed")
        for row in failed:
            writer = next(step for step in row["trace"] if step["component"] == "writer")
            answer = json.dumps(writer["output"]["answer"], ensure_ascii=False)
            print(f"  {row['phase']} repeat {row['repeat']}: {row['evidence'][signal.id]}")
            print(f"    AI reply: {answer}")


def run_openai(args, parser):
    conditions = CONDITIONS[:1] if args.healthy_only else CONDITIONS
    editions = ("current",) if args.healthy_only else ("current", "archive")
    total_runs = len(conditions) * len(PHASES) * args.repeats
    if not args.resume:
        check_call_plan(parser, total_runs, 0, args.max_calls)
    settings = openai_settings(args.model)
    prompts = dict(PROMPTS)
    configuration = {
        "version": 2,
        **settings,
        "prompts": prompts,
        "repeats": args.repeats,
        "tests": args.tests,
        "conditions": [c.id for c in conditions],
        "cases": [[asdict(question), facts] for question, facts in CASES],
        "documents": {edition: read_documents(DOCUMENTS / edition) for edition in editions},
    }
    path = args.out.with_name(args.out.name + ".checkpoint.jsonl")
    with open_checkpoint(path, configuration, args.resume) as checkpoint:
        remaining = total_runs - len(checkpoint.runs)
        if remaining < 0:
            raise ValueError("The OpenAI checkpoint contains more runs than planned.")
        if args.resume:
            check_call_plan(parser, remaining, checkpoint.calls, args.max_calls)

        def model_for_seed(seed):
            return tracked_openai_model(seed, settings, prompts, checkpoint, args.max_calls)

        try:
            data = write_runs(
                args.out, args.repeats, model_for_seed, "recorded", args.tests, checkpoint,
                healthy_only=args.healthy_only,
            )
            print(f"Wrote {len(data['runs'])} recorded runs to {args.out}")
        finally:
            if args.healthy_only:
                print_healthy_summary(checkpoint.runs, TEST_GROUPS[args.tests], "recorded")
            print_token_totals(*checkpoint.token_totals())


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", choices=("fake", "openai"), default="fake",
                        help="use the offline simulation (default) or OpenAI")
    parser.add_argument("--model", default=DEFAULT_OPENAI_MODEL,
                        help=f"OpenAI model ID (default: {DEFAULT_OPENAI_MODEL})")
    parser.add_argument("--repeats", type=positive_int, default=5,
                        help="runs for each condition in each phase (default: 5)")
    parser.add_argument("--out", type=Path, default=Path("runs.json"),
                        help="destination for the runs file (default: runs.json)")
    parser.add_argument("--tests", choices=tuple(TEST_GROUPS), default="all",
                        help="run all checks (default) or just the four answer checks")
    parser.add_argument("--healthy-only", action="store_true",
                        help="run only the healthy condition and print each check's failures")
    parser.add_argument("--max-calls", type=positive_int,
                        help="total OpenAI calls allowed, including retries and calls before resuming")
    parser.add_argument("--resume", action="store_true",
                        help="continue an OpenAI run from the checkpoint next to --out")
    args = parser.parse_args(argv)

    if args.out.is_dir():
        parser.error("--out must name a file")
    if args.resume and args.source != "openai":
        parser.error("--resume requires --source openai")
    try:
        if args.source == "openai":
            run_openai(args, parser)
            return 0
        data = write_runs(args.out, args.repeats, fake_model, "simulated", args.tests,
                          healthy_only=args.healthy_only)
    except (ProviderError, OSError, ValueError) as error:
        print(f"Run stopped: {error}", file=sys.stderr)
        return 1

    print(f"Wrote {len(data['runs'])} simulated runs to {args.out}")
    if args.healthy_only:
        print_healthy_summary(data["runs"], TEST_GROUPS[args.tests], "simulated")
    print_token_totals(0, 0)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
