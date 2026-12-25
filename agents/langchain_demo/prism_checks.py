"""A local LangGraph with a fake chat model and a dictionary lookup tool."""

from typing import TypedDict

import prism
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.tools import tool
from langgraph.graph import END, START, StateGraph

from prism.sdk.langchain import agent


FACTS = {"hours": "9 a.m.", "rooms": "4 study rooms"}


class State(TypedDict, total=False):
    question: str
    fact: str
    answer: str


class LocalModel(BaseChatModel):
    @property
    def _llm_type(self):
        return "library-fake"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=messages[-1].content))])


model = LocalModel(name="library reply")


@tool
def lookup_fact(question: str) -> str:
    """Look up a fact in the local library."""
    return FACTS[question]


def research(state: State):
    return {"fact": lookup_fact.invoke({"question": state["question"]})}


async def write(state: State):
    message = await model.ainvoke(state["fact"])
    return {"answer": message.content}


builder = StateGraph(State)
builder.add_node("research", research)
builder.add_node("write", write)
builder.add_edge(START, "research")
builder.add_edge("research", "write")
builder.add_edge("write", END)
graph = builder.compile()

agent(graph, source="simulated", input_map=lambda question: {"question": question},
      output_map=lambda state: state["answer"])

prism.case("hours", expected={"answer": "9 a.m."})
prism.case("rooms", expected={"answer": "4 study rooms"})


@prism.test
def has_expected_answer(run):
    assert run.expected["answer"] in run.output


@prism.check(step="tool lookup_fact")
def lookup_found_a_fact(run):
    assert run.step("tool lookup_fact").output is not None
