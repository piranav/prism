import prism

from library import answer


prism.agent(answer, source="simulated")
prism.case("hours", expected={"answer": "9 a.m."})
prism.case("rooms", expected={"answer": "4 study rooms"})


@prism.test
def answered(run):
    """The reply includes the expected answer."""
    assert run.expected["answer"] in run.output, "The reply did not include the expected answer."


@prism.check(step="lookup")
def lookup_ran_without_error(run):
    """The lookup reached its return without raising an error."""
    assert run.step("lookup").error is None, "The lookup raised an error."


@prism.check(step="lookup")
def lookup_received_the_topic(run):
    """The lookup received the user input."""
    assert run.step("lookup").input.get("topic") == run.input, "The lookup lost the user input."


@prism.check(step="lookup")
def lookup_returned_a_value(run):
    """The lookup returned a value."""
    assert run.step("lookup").output is not None, "The lookup returned nothing."
