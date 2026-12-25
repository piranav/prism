"""Supervise each CLI agent run in a process that can be stopped from outside."""

import asyncio
import json
import os
import runpy
import signal
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock, Thread
from time import monotonic

from .api import Fault, registration
from .journal import decode, encode
from .runner import Job, crashed_job, evaluate_job
from .settings import discover_steps
from .tracing import keep_substitutes_until_exit


DEFAULT_MAX_STEPS = 50
DEFAULT_TIMEOUT = 120
WORKER_STARTUP_TIMEOUT = 120


def load_experiment(path):
    with registration() as experiment:
        runpy.run_path(str(path))
    experiment.validate()
    discover_steps(experiment)
    return experiment


def write_result(path, data):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=True), encoding="utf-8")
    temporary.replace(path)


def work(directory):
    directory = Path(directory)
    request = json.loads((directory / "request").read_text(encoding="utf-8"))
    warnings = []
    keep_substitutes_until_exit()
    try:
        experiment = load_experiment(request["configuration"])
        case = experiment.cases[request["case"]]
        job = Job(request["phase"], request["repeat"], case)
        fault = Fault(**request["fault"]) if request["fault"] is not None else None
        if fault is not None and fault.kind == "custom":
            original = next(item for item in experiment.faults if item.id == fault.id)
            fault = replace(fault, function=original.function)
    except Exception:
        write_result(directory / "result", {"startup_error": True})
        return

    max_steps = request["max_steps"]
    timeout = request["timeout"]
    count = 0
    lock = Lock()

    def stop(message):
        write_result(directory / "limit", message)
        os._exit(70)

    def step_started():
        nonlocal count
        with lock:
            if count >= max_steps:
                stop(f"Reached --max-steps ({max_steps}) before the next step call.")
            count += 1

    def agent_finished():
        if monotonic() - started >= timeout:
            stop(timeout_message(timeout))
        (directory / "captured").touch()

    async def evaluate():
        record = await evaluate_job(
            experiment, job, request["condition"], fault, decode(request["stale_output"]),
            healthy_number=request["healthy_number"], announce=warnings.append,
            step_started=step_started, on_fault_applied=lambda: (directory / "applied").touch(),
            agent_finished=agent_finished,
        )
        write_result(directory / "result", {"record": record, "warnings": warnings})

    started = monotonic()
    write_result(directory / "ready", started)
    asyncio.run(evaluate())


def timeout_message(timeout):
    return f"Reached --timeout ({timeout:g} seconds) before the agent finished."


def stop_process(process):
    try:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    except ProcessLookupError:
        pass
    except PermissionError:
        # Darwin can report EPERM when the worker has already exited.
        if process.poll() is None:
            process.kill()
    process.wait()


class SupervisedRuns:
    def __init__(self, configuration, max_steps, timeout):
        self.configuration = configuration
        self.max_steps = max_steps
        self.timeout = timeout

    async def __call__(self, experiment, job, condition, fault=None, stale_output=None, *,
                       healthy_number=None, announce=print):
        with TemporaryDirectory(prefix="prism-run-") as temporary:
            directory = Path(temporary)
            request = {
                "configuration": str(self.configuration),
                "case": next(i for i, case in enumerate(experiment.cases) if case is job.case),
                "phase": job.phase,
                "repeat": job.repeat,
                "condition": condition,
                "fault": vars(replace(fault, function=None)) if fault is not None else None,
                "stale_output": encode(stale_output),
                "healthy_number": healthy_number,
                "max_steps": self.max_steps,
                "timeout": self.timeout,
            }
            write_result(directory / "request", request)
            # Preserve the caller's import path, including packages installed in editable mode.
            bootstrap = ("import json, sys; sys.path[:0] = json.loads(sys.argv[1]); "
                         "from prism.sdk.worker import work; work(sys.argv[2])")
            process = subprocess.Popen(
                [sys.executable, "-I", "-c", bootstrap, json.dumps(sys.path), temporary],
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                start_new_session=os.name == "posix",
            )
            try:
                record = await self.wait(process, directory, announce)
            except BaseException:
                stop_process(process)
                raise
            if isinstance(record, str):
                stop_process(process)
                return crashed_job(job, condition, experiment.signals, record,
                                   healthy_number=healthy_number, applied=(directory / "applied").exists())
            # The result can be ready while a non-daemon thread finishes safe background work.
            Thread(target=process.wait, daemon=True).start()
            return record

    async def wait(self, process, directory, announce):
        startup_deadline = monotonic() + WORKER_STARTUP_TIMEOUT
        ready = directory / "ready"
        result = directory / "result"
        limit = directory / "limit"
        captured = directory / "captured"
        started = None
        while True:
            if result.exists():
                data = json.loads(result.read_text(encoding="utf-8"))
                if data.get("startup_error"):
                    raise RuntimeError("The agent worker could not load the experiment configuration.")
                for warning in data["warnings"]:
                    announce(warning)
                return data["record"]
            if limit.exists():
                return json.loads(limit.read_text(encoding="utf-8"))
            if started is None and ready.exists():
                started = json.loads(ready.read_text(encoding="utf-8"))
            if started is not None and not captured.exists() and monotonic() >= started + self.timeout:
                return timeout_message(self.timeout)
            if started is None and monotonic() >= startup_deadline:
                raise RuntimeError("The agent worker did not start within 120 seconds.")
            status = process.poll()
            if status is not None and not (result.exists() or limit.exists()):
                if started is None:
                    raise RuntimeError(f"The agent worker exited during startup (status {status}).")
                return f"The agent worker exited before returning a result (status {status})."
            await asyncio.sleep(0.01)
