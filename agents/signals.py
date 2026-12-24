"""Checks that use the question, reference facts and recorded steps."""
import re
from dataclasses import dataclass
from typing import Callable

from .facts import matches_fact
from .swarm import Question


@dataclass(frozen=True)
class Observation:
    question: Question
    facts: dict[str, str]
    plan: dict
    research: dict
    writer: dict

    @property
    def answer(self):
        return self.writer["output"]["answer"]


def missing_topics(topics, observed):
    return ", ".join(sorted(set(topics) - set(observed)))


def plan_complete(obs):
    missing = missing_topics(obs.facts, obs.plan["output"]["steps"])
    if missing:
        return f"The plan left out these topics: {missing}."


def plan_relevant(obs):
    steps = obs.plan["output"]["steps"]
    extra = missing_topics(steps, obs.facts)
    if extra:
        return f"The plan included unasked topics: {extra}."
    if len(steps) != len(set(steps)):
        return "The plan repeated a topic."


def sources_found(obs):
    if not obs.research["output"]["sources"]:
        return "The researcher returned zero sources."


def notes_nonempty(obs):
    if not obs.research["output"]["notes"]:
        return "The researcher returned zero notes."


def research_complete(obs):
    notes = obs.research["output"]["notes"]
    missing = missing_topics(obs.facts, (note["topic"] for note in notes))
    if missing:
        return f"The research notes left out these topics: {missing}."


def research_current(obs):
    for note in obs.research["output"]["notes"]:
        expected = obs.facts.get(note["topic"])
        if expected is not None and not matches_fact(note["topic"], note["fact"], expected):
            return f"The note for {note['topic']} gave a different value from the current library facts."


def notes_grounded(obs):
    documents = obs.research["input"]["documents"]
    for note in obs.research["output"]["notes"]:
        source = documents.get(note["source"], "")
        facts = (line.partition(":") for line in source.splitlines())
        if not any(
            separator and topic.strip() == note["topic"] and matches_fact(topic.strip(), note["fact"], fact)
            for topic, separator, fact in facts
        ):
            return "A research note did not match a line in the document it cited."


def handoff_notes(obs):
    if obs.writer["input"]["notes"] != obs.research["output"]["notes"]:
        return "The writer received different notes from the notes the researcher returned."


def handoff_sources(obs):
    if obs.writer["input"]["sources"] != obs.research["output"]["sources"]:
        return "The writer received a different source list from the list the researcher returned."


def final_correct(obs):
    missing = [topic for topic, fact in obs.facts.items() if not matches_fact(topic, obs.answer, fact)]
    if missing:
        return f"The answer left out the expected facts for these topics: {', '.join(missing)}."


def follows_format(obs):
    lines = [line for line in obs.answer.splitlines() if line.strip()]
    if obs.question.answer_format == "bullets" and (
        not lines or any(not line.startswith("- ") for line in lines)
    ):
        return "The answer did not use the requested bullet format."


def citations(answer):
    return re.findall(r"\[([^\[\]\n]+)\]", answer)


def cites_source(obs):
    if not citations(obs.answer):
        return "The answer contained zero source citations."


def citations_valid(obs):
    sources = set(obs.writer["input"]["sources"])
    if set(citations(obs.answer)) - sources:
        return "The answer cited a file outside the source list the writer received."


def uses_notes(obs):
    for note in obs.writer["input"]["notes"]:
        if not matches_fact(note["topic"], obs.answer, note["fact"]):
            return "The answer left out a fact from the notes the writer received."


def answer_nonempty(obs):
    if not obs.answer.strip():
        return "The writer returned an empty answer."


@dataclass(frozen=True)
class Signal:
    label: str
    checks: str
    check: Callable[[Observation], str | None]

    @property
    def id(self):
        return self.check.__name__

    def metadata(self):
        return {"id": self.id, "label": self.label, "checks": self.checks, "cost": 1}


SIGNALS = (
    Signal("Plan covers the question", "The plan includes every asked topic.", plan_complete),
    Signal("Plan stays on topic", "The plan has no extra or repeated topics.", plan_relevant),
    Signal("Research found sources", "The researcher listed at least one source.", sources_found),
    Signal("Research found notes", "The researcher returned at least one note.", notes_nonempty),
    Signal("Research covers the question", "There is a note for every asked topic.", research_complete),
    Signal("Research facts are current", "Notes on asked topics match the current facts.", research_current),
    Signal("Notes match their sources", "Each note matches its cited document.", notes_grounded),
    Signal("Notes reached the writer", "The writer received all the notes the researcher returned.", handoff_notes),
    Signal("Sources reached the writer", "The writer received the source list the researcher returned.", handoff_sources),
    Signal("Answer has the expected facts", "The answer includes the expected facts.", final_correct),
    Signal("Answer follows the format", "The answer uses the requested format.", follows_format),
    Signal("Answer cites a source", "The answer includes at least one source citation.", cites_source),
    Signal("Citations use supplied sources", "Every cited file was supplied to the writer.", citations_valid),
    Signal("Answer uses the notes", "The answer includes every fact the writer received.", uses_notes),
    Signal("Answer is nonempty", "The answer contains text.", answer_nonempty),
)


ANSWER_CHECKS = (final_correct, follows_format, cites_source, answer_nonempty)
TEST_GROUPS = {
    "all": SIGNALS,
    "answer": tuple(signal for signal in SIGNALS if signal.check in ANSWER_CHECKS),
}


def evaluate(question, expected_facts, trace, signals=SIGNALS):
    steps = {step["component"]: step for step in trace}
    observation = Observation(question, expected_facts, steps["planner"], steps["researcher"], steps["writer"])
    fired, evidence = {}, {}
    for signal in signals:
        failure = signal.check(observation)
        fired[signal.id] = failure is not None
        if failure is not None:
            evidence[signal.id] = failure
    return fired, evidence
