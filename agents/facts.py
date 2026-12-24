"""Compare values in the library's four kinds of facts."""
import re


UNITS = "zero one two three four five six seven eight nine".split()
TEENS = "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()
NUMBERS = {word: value for value, word in enumerate(UNITS + TEENS)}
for value, word in enumerate(TENS, start=2):
    NUMBERS[word] = value * 10
    for offset, unit in enumerate(UNITS[1:], start=1):
        NUMBERS[f"{word}-{unit}"] = value * 10 + offset

NUMBER_WORDS = "|".join(word.replace("-", "[- ]") for word in NUMBERS)
NUMBER = rf"(?P<number>[0-9]+|{NUMBER_WORDS})"
VALUE_START = r"(?<![\w.,+–—-])"
UNITS_BY_TOPIC = {
    "study rooms": r"(?:study\s+)?rooms?",
    "loan period": r"days?|weeks?",
    "renewal limit": r"renewals?",
}
QUANTITIES = {
    topic: re.compile(rf"{VALUE_START}{NUMBER}[-\s]+(?P<unit>{units})\b")
    for topic, units in UNITS_BY_TOPIC.items()
}
CLOCK = re.compile(
    rf"{VALUE_START}(?P<hour>[0-9]{{1,2}})(?::(?P<minute>[0-5][0-9]))?"
    r"(?P<period>\s*[ap]\.?\s*m\.?)?(?![\w:])"
)


def normalized(text):
    return " ".join(text.casefold().split()).rstrip(".")


def quantities(pattern, text):
    for match in pattern.finditer(text):
        number = match["number"]
        amount = int(number) if number.isdecimal() else NUMBERS[number.replace(" ", "-")]
        yield amount * 7 if match["unit"].startswith("week") else amount


def clock_times(text):
    for match in CLOCK.finditer(text):
        hour = int(match["hour"])
        minutes = match["minute"]
        period = match["period"]
        if period and 1 <= hour <= 12:
            hour = hour % 12 + (12 if period.strip().startswith("p") else 0)
        elif period or minutes is None or hour >= 24:
            continue
        yield hour * 60 + int(minutes or "0")


def values(topic, text):
    text = normalized(text)
    if topic == "opening time":
        return set(clock_times(text))
    if topic in QUANTITIES:
        return set(quantities(QUANTITIES[topic], text))
    return set()


def matches_fact(topic, text, expected):
    expected_values = values(topic, expected)
    if expected_values:
        return values(topic, text) == expected_values

    # For unparsed notes, still check for the words the writer was given.
    fact = normalized(expected).removeprefix(f"{topic.casefold()}:").strip()
    return bool(fact and re.search(rf"(?<!\w){re.escape(fact)}(?!\w)", normalized(text)))
