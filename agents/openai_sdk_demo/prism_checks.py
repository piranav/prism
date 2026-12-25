"""An OpenAI Agents SDK handoff exercised without provider calls."""

import prism
from agents import Agent, Model, Usage
from agents.items import ModelResponse
from openai.types.responses import ResponseFunctionToolCall, ResponseOutputMessage, ResponseOutputText

from prism.sdk.openai_agents import agent


FACTS = {"hours": "9 a.m.", "rooms": "4 study rooms"}


class LibraryModel(Model):
    async def get_response(self, *, input, handoffs, **options):
        if handoffs:
            items = [ResponseFunctionToolCall(
                arguments="{}", call_id="transfer", name=handoffs[0].tool_name, type="function_call",
            )]
        else:
            question = input if isinstance(input, str) else next(
                (item.get("content") for item in input if item.get("role") == "user"), None
            )
            answer = FACTS.get(question, "I couldn't find the answer.")
            items = [ResponseOutputMessage(
                id="library-answer", role="assistant", type="message", status="completed",
                content=[ResponseOutputText(type="output_text", text=answer, annotations=[])],
            )]
        return ModelResponse(output=items, usage=Usage(), response_id=None)

    async def stream_response(self, *args, **kwargs):
        raise NotImplementedError
        yield


model = LibraryModel()
researcher = Agent(name="Researcher", model=model)
planner = Agent(name="Planner", model=model, handoffs=[researcher])

agent(planner, source="simulated")
prism.case("hours", expected={"opening time": "9 a.m."})
prism.case("rooms", expected={"study rooms": "4 study rooms"})


@prism.test
def has_expected_answer(run):
    assert all(fact in run.output for fact in run.expected.values())


@prism.check(step="handoff Planner -> Researcher")
def handoff_kept_the_question(run):
    assert run.input in str(run.step("handoff Planner -> Researcher").output)
