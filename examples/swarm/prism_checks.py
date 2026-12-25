"""An offline three-step agent with a single existing answer test."""

import prism


FACTS = {"hours": "9 a.m.", "rooms": "4 study rooms"}


@prism.step("planner")
def plan(question):
    return question


@prism.step("researcher")
def research(topic):
    return FACTS.get(topic)


@prism.step("writer")
def write(fact):
    return f"The library has this information: {fact}" if fact else None


def answer(question):
    return write(research(plan(question)))


prism.agent(answer, source="simulated")
prism.case("hours", expected={"opening time": "9 a.m."})
prism.case("rooms", expected={"study rooms": "4 study rooms"})


@prism.test
def has_expected_facts(run):
    assert all(fact in run.output for fact in run.expected.values())


@prism.check(step="planner")
def plan_kept_the_question(run):
    assert run.step("planner").output == run.input


@prism.check(step="researcher")
def research_found_a_fact(run):
    assert run.step("researcher").output in run.expected.values()


@prism.check(step="writer")
def writer_produced_an_answer(run):
    assert run.step("writer").output is not None
