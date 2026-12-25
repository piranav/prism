from prism import sdk

from library import answer


sdk.agent(answer, source="simulated")
sdk.case("hours", expected={"answer": "9 a.m."})
sdk.case("rooms", expected={"answer": "4 study rooms"})


@sdk.test
def answered(run):
    """The reply includes the expected answer."""
    assert run.expected["answer"] in run.output, "The reply did not include the expected answer."


@sdk.check(step="lookup")
def lookup_ran_without_error(run):
    """The lookup reached its return without raising an error."""
    assert run.step("lookup").error is None, "The lookup raised an error."


@sdk.check(step="lookup")
def lookup_received_the_topic(run):
    """The lookup received the user input."""
    assert run.step("lookup").input.get("topic") == run.input, "The lookup lost the user input."


@sdk.check(step="lookup")
def lookup_returned_a_value(run):
    """The lookup returned a value."""
    assert run.step("lookup").output is not None, "The lookup returned nothing."
