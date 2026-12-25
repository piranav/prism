"""Durable run records and a budget ledger for one experiment."""

import json
import os
from contextlib import contextmanager


def encode(value):
    """Store plain Python values without executing code when a checkpoint is read."""
    kind = type(value)
    if value is None or kind in (str, bool, int, float):
        return value
    if kind in (list, tuple):
        return [kind.__name__, [encode(item) for item in value]]
    if kind is dict:
        return ["dict", [[encode(key), encode(item)] for key, item in value.items()]]
    raise TypeError(f"Cannot checkpoint {kind.__name__} as a stale value")


def decode(value):
    if not isinstance(value, list):
        return value
    kind, items = value
    if kind == "dict":
        return {decode(key): decode(item) for key, item in items}
    if kind == "tuple":
        return tuple(map(decode, items))
    return list(map(decode, items))


class Journal:
    def __init__(self, file):
        self.file = file
        self.attempts = 0
        self.finished = []
        self.completed = False
        records = self.read_records()
        first = next(records, None)
        self.settings = first.get("settings") if first is not None else None
        if first is not None and not isinstance(self.settings, dict):
            raise ValueError("The checkpoint has invalid experiment settings.")
        for record in records:
            if self.completed:
                raise ValueError("The checkpoint contains records after the completed run.")
            if record == {"completed": True}:
                self.completed = True
            elif record == {"started": True}:
                self.attempts += 1
            elif "row" in record and len(self.finished) < self.attempts:
                self.finished.append(record)
            else:
                raise ValueError("The checkpoint contains an invalid run record.")

    def check_mode(self, path, settings, *, resume, restart):
        if resume:
            if self.settings is None:
                raise ValueError("The checkpoint has no experiment settings.")
            if self.settings != settings:
                raise ValueError("The checkpoint settings changed. Resume with the original cases, tests, faults, and limits.")
        elif self.settings is not None and not (restart or self.completed or self.has_legacy_results(path.parent)):
            raise ValueError("The previous run was interrupted. Use --resume to continue or --restart to start over.")

    def has_legacy_results(self, directory):
        """Recognize completed checkpoints from before the completion marker."""
        if not self.finished or not all((directory / name).is_file() for name in ("advice.json", "report.json")):
            return False
        try:
            runs = json.loads((directory / "runs.json").read_text(encoding="utf-8"))["runs"]
        except (OSError, ValueError, KeyError, TypeError):
            return False
        return runs == [entry["row"] for entry in self.finished]

    def reset(self, settings):
        self.file.seek(0)
        self.file.truncate()
        self.attempts = 0
        self.finished.clear()
        self.completed = False
        self.settings = settings
        self.append({"settings": settings})

    def read_records(self):
        while True:
            offset = self.file.tell()
            line = self.file.readline()
            if not line:
                return
            if not line.endswith(b"\n"):
                self.file.seek(offset)
                self.file.truncate()
                return
            record = json.loads(line)
            if not isinstance(record, dict):
                raise ValueError("The checkpoint contains an invalid record.")
            yield record

    def append(self, record):
        self.file.seek(0, os.SEEK_END)
        self.file.write((json.dumps(record, ensure_ascii=True) + "\n").encode("utf-8"))
        self.file.flush()
        os.fsync(self.file.fileno())

    def start(self, limit):
        if self.attempts >= limit:
            raise ValueError(f"Reached --max-runs ({limit}), including interrupted attempts.")
        self.append({"started": True})
        self.attempts += 1

    def finish(self, record):
        self.append(record)
        self.finished.append(record)

    def complete(self):
        if not self.completed:
            self.append({"completed": True})
            self.completed = True


@contextmanager
def open_journal(path, resume):
    with path.open("r+b" if resume else "a+b") as file:
        file.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise OSError("Another Prism run may be using this checkpoint.") from error
        file.seek(0)
        yield Journal(file)
