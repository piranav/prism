"""Run three model steps and record the inputs and outputs of each step."""
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path


DOCUMENTS = Path(__file__).with_name("documents")
COMPONENTS = ("planner", "researcher", "writer")
TOPICS = ("opening time", "study rooms", "loan period", "renewal limit")


@dataclass(frozen=True)
class Question:
    text: str
    answer_format: str = "bullets"


def read_documents(folder):
    return {path.name: path.read_text(encoding="utf-8") for path in sorted(folder.glob("*.txt"))}


def steps(model):
    def planner(payload):
        return model("planner", payload)

    def researcher(payload):
        return model("researcher", payload)

    def writer(payload):
        return model("writer", payload)

    return {"planner": planner, "researcher": researcher, "writer": writer}


def run_swarm(question, documents, stages):
    trace = []

    def record(component, payload):
        received, output = stages[component](payload)
        trace.append({
            "component": component,
            "input": deepcopy(received),
            "output": deepcopy(output),
        })
        return output

    plan = record("planner", {"question": question.text, "topics": list(TOPICS)})
    research = record("researcher", {"plan": plan, "documents": documents})
    record("writer", {
        "question": question.text,
        "format": question.answer_format,
        "notes": research["notes"],
        "sources": research["sources"],
    })
    return trace
