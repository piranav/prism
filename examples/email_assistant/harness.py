"""Run the pinned email assistant and apply its existing tests to saved state."""

import os
import sys
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from threading import Lock
from types import SimpleNamespace
from unittest.mock import patch

import prism
from langchain_core.callbacks import BaseCallbackHandler

from prism.sdk.api import current
from prism.sdk.langchain import agent
from prism.sdk.runner import planned_ceiling

UPSTREAM = Path(__file__).resolve().parent / "_upstream"
MODEL = "gpt-6-luna"
EMAIL_NUMBERS = (4, 15)
MAX_AGENT_MODEL_CALLS = 12
MAX_GRADER_MODEL_CALLS = 1
DEFAULT_REPEATS = 2
EFFORTS = ("none", "low")
DEFAULT_EFFORT = "none"


class AgentModelBudget(BaseCallbackHandler):
    raise_error = True

    def __init__(self):
        self.calls = 0
        self.lock = Lock()

    def on_chat_model_start(self, serialized, messages, **kwargs):
        with self.lock:
            if self.calls >= MAX_AGENT_MODEL_CALLS:
                raise RuntimeError(f"Reached the example's limit of {MAX_AGENT_MODEL_CALLS} agent model calls.")
            self.calls += 1


def load_model(model, *, effort, **settings):
    from langchain_openai import ChatOpenAI

    if not os.environ.get("OPENAI_API_KEY"):
        raise ValueError("Set OPENAI_API_KEY in the environment before running the email assistant.")
    return ChatOpenAI(model=model, reasoning_effort=effort, use_responses_api=True, max_retries=0, **settings)


def load_source(name, path):
    spec = spec_from_file_location(name, path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_upstream(model_factory, budget, effort):
    if not (UPSTREAM / "tests" / "test_response.py").is_file():
        raise ValueError("Run examples/email_assistant/setup.sh to check out the upstream project.")

    agent_models = iter(("email triage", "email response"))

    def init_chat_model(name, **kwargs):
        if name == "openai:gpt-4.1":
            return model_factory(MODEL, effort=effort, name=next(agent_models), callbacks=[budget])
        if name == "openai:gpt-4o":
            return model_factory(MODEL, effort=effort, name="email grader")
        raise ValueError(f"Unexpected upstream model {name}. Check the upstream revision.")

    for variable in ("LANGSMITH_TRACING", "LANGSMITH_TRACING_V2", "LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2"):
        os.environ[variable] = "false"

    upstream_src = str(UPSTREAM / "src")
    sys.path.insert(0, upstream_src)
    try:
        # Keep upstream's .env loading from overriding the caller's environment.
        with patch("dotenv.load_dotenv", return_value=False), patch("langchain.chat_models.init_chat_model", init_chat_model):
            graph = load_source("_prism_email_graph", Path(upstream_src) / "email_assistant" / "email_assistant.py")
            tests = load_source("_prism_email_response_tests", UPSTREAM / "tests" / "test_response.py")
    finally:
        sys.path.remove(upstream_src)
    return graph, tests


class RecordedAssistant:
    """Give each upstream test the same state that Prism's agent returned."""

    def __init__(self, state, email_input):
        self.state = state
        self.email_input = email_input

    def invoke(self, inputs, config):
        if inputs != {"email_input": self.email_input}:
            raise ValueError("The test requested a different email from the recorded run.")
        return self.state

    def get_state(self, config):
        return SimpleNamespace(values=self.state)


def apply_upstream_test(tests, test, run):
    if run.error is not None:
        raise AssertionError(run.error)
    state = run.output
    if not isinstance(state, dict) or not state.get("messages"):
        raise AssertionError("The assistant returned no messages to evaluate.")
    assistant = RecordedAssistant(state, run.expected["email_input"])
    details = {}
    local_log = SimpleNamespace(log_inputs=lambda value: None, log_outputs=details.update,
                                log_feedback=lambda **value: details.update(value))
    with patch.multiple(tests, AGENT_MODULE="email_assistant", t=local_log,
                        setup_assistant=lambda: (assistant, {}, None)):
        try:
            test(run.expected["email_input"], run.input, run.expected["criteria"], run.expected["tool_calls"])
        except AssertionError as error:
            if details.get("missing_calls"):
                raise AssertionError(f"Missing expected tool calls {details['missing_calls']}.") from error
            if details.get("justification"):
                raise AssertionError(details["justification"]) from error
            raise


def require_tool_result(run, name, prefix):
    calls = [entry for entry in run.trace if entry.name == f"tool {name}"]
    assert calls, f"The assistant did not run {name}."
    assert all(call.error is None and isinstance(call.output, str) and call.output.startswith(prefix)
               for call in calls), f"{name} did not return its normal result."


def register(*, effort=DEFAULT_EFFORT, source="recorded", model_factory=load_model):
    if effort not in EFFORTS:
        raise ValueError("Use none or low for the email assistant's reasoning effort.")
    current().settings["email_effort"] = effort
    budget = AgentModelBudget()
    graph, tests = load_upstream(model_factory, budget, effort)
    indexes = {tests.email_names[number - 1]: number - 1 for number in EMAIL_NUMBERS}

    def email_input(name):
        budget.calls = 0
        return {"email_input": tests.email_inputs[indexes[name]]}

    agent(graph.email_assistant, source=source, input_map=email_input,
          output_map=lambda state: state, config={"recursion_limit": 30},
          resources=(*graph.tools, graph.llm, graph.llm_router, graph.llm_with_tools))
    for name, index in indexes.items():
        assert tests.triage_outputs_list[index] == "respond"
        prism.case(name, expected={"email_input": tests.email_inputs[index],
                                   "criteria": tests.response_criteria_list[index],
                                   "tool_calls": tests.expected_tool_calls[index]})

    @prism.test
    def expected_tool_calls(run):
        """The upstream tool-call test expects all listed calls and allows extras."""
        apply_upstream_test(tests, tests.test_email_dataset_tool_calls, run)

    @prism.test
    def response_criteria(run):
        """The upstream AI grader checks the messages against the email's response criteria."""
        apply_upstream_test(tests, tests.test_response_criteria_evaluation, run)

    @prism.check(step="tool check_calendar_availability")
    def calendar_returned_availability(run):
        """The calendar tool returned available times."""
        require_tool_result(run, "check_calendar_availability", "Available times on ")

    @prism.check(step="tool schedule_meeting")
    def calendar_returned_confirmation(run):
        """The scheduling tool returned a meeting confirmation."""
        require_tool_result(run, "schedule_meeting", "Meeting '")

    @prism.check(step="tool write_email")
    def email_returned_confirmation(run):
        """The email tool returned a send confirmation."""
        require_tool_result(run, "write_email", "Email sent to ")


def print_full_budget():
    runs = planned_ceiling(current(), DEFAULT_REPEATS)
    calls = runs * (MAX_AGENT_MODEL_CALLS + MAX_GRADER_MODEL_CALLS)
    print(f"With the default repeats, up to {runs} agent runs and {calls} model calls "
          f"({MAX_AGENT_MODEL_CALLS} agent calls and {MAX_GRADER_MODEL_CALLS} grader call per run).",
          flush=True)
