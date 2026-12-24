"""Persist completed runs and reserved provider calls in an append-only file."""
import json
import os
from contextlib import contextmanager

from .models import ProviderError


def lock(file):
    file.seek(0)
    try:
        if os.name == "nt":
            import msvcrt

            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        raise OSError("Could not lock the OpenAI checkpoint; another run may be using it.") from error


def read_records(file):
    while True:
        start = file.tell()
        line = file.readline()
        if not line:
            return
        if not line.endswith(b"\n"):
            # An interrupted append was never committed as a complete record.
            file.seek(start)
            file.truncate()
            return
        record = json.loads(line)
        if not isinstance(record, dict):
            raise ValueError("Invalid OpenAI checkpoint record.")
        yield record


class Checkpoint:
    def __init__(self, file, configuration, resume):
        self.file = file
        self.calls = 0
        self.usage = []
        self.runs = []
        records = read_records(file)
        header = next(records, None)
        if header is None:
            self.append({"configuration": configuration})
            return
        if not resume:
            raise ValueError("An OpenAI checkpoint already exists. Use --resume or a different --out.")
        if header != {"configuration": configuration}:
            raise ValueError("The OpenAI checkpoint does not match this run's settings or documents.")
        for record in records:
            if record == {"call": True}:
                self.calls += 1
            elif isinstance(record.get("usage"), dict):
                self.usage.append(record["usage"])
            elif isinstance(record.get("run"), dict):
                self.runs.append(record["run"])
            else:
                raise ValueError("Invalid OpenAI checkpoint record.")

    def append(self, record):
        self.file.seek(0, os.SEEK_END)
        self.file.write((json.dumps(record) + "\n").encode("utf-8"))
        self.file.flush()
        os.fsync(self.file.fileno())

    def reserve_call(self, limit):
        if self.calls >= limit:
            raise ProviderError(f"Reached --max-calls ({limit}), including retries.")
        # Reserve before sending so an interruption cannot erase a paid attempt.
        self.append({"call": True})
        self.calls += 1

    def record_run(self, run):
        self.append({"run": run})
        self.runs.append(run)

    def record_usage(self, input_tokens, output_tokens):
        usage = {"input_tokens": input_tokens, "output_tokens": output_tokens}
        self.append({"usage": usage})
        self.usage.append(usage)

    def token_totals(self):
        return (
            sum(row["input_tokens"] for row in self.usage),
            sum(row["output_tokens"] for row in self.usage),
            self.calls - len(self.usage),
        )


@contextmanager
def open_checkpoint(path, configuration, resume):
    with path.open("r+b" if resume else "a+b") as file:
        lock(file)
        file.seek(0)
        yield Checkpoint(file, configuration, resume)
