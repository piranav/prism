from prism import sdk


CATALOG = {"hours": "9 a.m.", "rooms": "4 study rooms"}


@sdk.step("lookup")
def lookup(topic):
    return CATALOG.get(topic)


def answer(topic):
    try:
        result = lookup(topic)
    except RuntimeError:
        result = None
    if result is None:
        return "I couldn't find that information."
    return result
