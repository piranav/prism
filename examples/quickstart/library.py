import prism


CATALOG = {"hours": "9 a.m.", "rooms": "4 study rooms"}


@prism.step("lookup")
def lookup(topic):
    return CATALOG.get(topic)


@prism.step("format answer")
def format_answer(fact):
    if fact is None:
        return "I couldn't find that information."
    return f"The library has this information: {fact}"


def answer(topic):
    try:
        result = lookup(topic)
    except RuntimeError:
        result = None
    return format_answer(result)
