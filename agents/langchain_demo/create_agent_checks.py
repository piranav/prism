"""Exercise a create_agent graph with one local model and one local tool."""

import prism
from langchain.agents import create_agent
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import tool

from prism.sdk.langchain import agent


FACTS = {"hours": "9 a.m.", "rooms": "4 study rooms"}


class LocalModel(BaseChatModel):
    @property
    def _llm_type(self):
        return "library-tool-fixture"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        if isinstance(messages[-1], ToolMessage):
            message = AIMessage(content=messages[-1].content)
        else:
            question = next(message.content for message in messages if isinstance(message, HumanMessage))
            message = AIMessage(content="", tool_calls=[
                {"name": "lookup", "args": {"question": question}, "id": "lookup", "type": "tool_call"}
            ])
        return ChatResult(generations=[ChatGeneration(message=message)])


@tool
def lookup(question: str) -> str:
    """Find a fact in an in-memory library."""
    return FACTS[question]


model = LocalModel(name="library tool model")
graph = create_agent(model, tools=[lookup])
agent(graph, source="simulated")
prism.case("hours", expected={"answer": "9 a.m."})
prism.case("rooms", expected={"answer": "4 study rooms"})


@prism.test
def has_expected_answer(run):
    assert run.expected["answer"] in run.output
