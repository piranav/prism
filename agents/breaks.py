"""Apply faults outside the agents, using ordinary inputs and outputs."""
from dataclasses import dataclass
from typing import Callable

from .swarm import DOCUMENTS, read_documents


def drop_step(output):
    return {**output, "steps": output["steps"][:-1]}


def stale_documents(payload):
    return {**payload, "documents": read_documents(DOCUMENTS / "archive")}


@dataclass(frozen=True)
class Condition:
    id: str
    label: str
    component: str | None
    what_we_did: str
    stage: str | None = None
    change_input: Callable[[dict], dict] | None = None
    change_output: Callable[[dict], dict] | None = None

    def metadata(self):
        return {key: getattr(self, key) for key in ("id", "label", "component", "what_we_did")}

    def wrap(self, stages):
        wrapped = {}
        for name, agent in stages.items():
            change_input = self.change_input if name == self.stage else None
            change_output = self.change_output if name == self.stage else None

            def invoke(payload, agent=agent, change_input=change_input, change_output=change_output):
                received = change_input(payload) if change_input else payload
                output = agent(received)
                return received, change_output(output) if change_output else output

            wrapped[name] = invoke
        return wrapped


CONDITIONS = (
    Condition("healthy", "Healthy", None, "Nothing. This is the normal system."),
    Condition("planner_drops_step", "Planner drops a step", "planner",
              "Removed one step from the plan.", "planner", change_output=drop_step),
    Condition("research_empty", "Search returns nothing", "researcher",
              "Gave the researcher no documents.", "researcher",
              change_input=lambda payload: {**payload, "documents": {}}),
    Condition("research_stale", "Search returns old pages", "researcher",
              "Gave the researcher archived documents.", "researcher", change_input=stale_documents),
    Condition("handoff_lost", "Handoff lost", "researcher->writer",
              "Cleared the notes and sources before they reached the writer.", "writer",
              change_input=lambda payload: {**payload, "notes": [], "sources": []}),
    Condition("writer_forgets", "Writer forgets instructions", "writer",
              "Cleared the requested answer format.", "writer",
              change_input=lambda payload: {**payload, "format": ""}),
    Condition("writer_ignores_sources", "Writer ignores sources", "writer",
              "Hid the source list from the writer.", "writer",
              change_input=lambda payload: {**payload, "sources": []}),
)
