"""One model interface: model(stage, payload) returns a structured result."""
import json
import os
import random
from http.client import HTTPException
from urllib.request import Request, urlopen

from .swarm import COMPONENTS


FAKE_SLIP_RATE = 0.05
DEFAULT_OPENAI_MODEL = "gpt-6-luna"


class ProviderError(RuntimeError):
    pass


class MalformedReply(ProviderError):
    pass


def fake_model(seed):
    rng = random.Random(seed)
    # Draw before shuffling any inputs so every condition gets the same slips.
    slips = {stage: rng.random() < FAKE_SLIP_RATE for stage in COMPONENTS}

    def model(stage, payload):
        if stage == "planner":
            question = payload["question"].casefold()
            topics = [topic for topic in payload["topics"] if topic in question]
            rng.shuffle(topics)
            if slips[stage]:
                topics = topics[:-1]
            return {"steps": topics}
        if stage == "researcher":
            notes = []
            for source, document in payload["documents"].items():
                for line in document.splitlines():
                    topic, separator, fact = line.partition(": ")
                    if separator and topic in payload["plan"]["steps"]:
                        notes.append({"topic": topic, "fact": fact, "source": source})
            rng.shuffle(notes)
            if slips[stage]:
                notes = notes[:-1]
            return {"notes": notes, "sources": sorted({note["source"] for note in notes})}

        prefix = "- " if payload["format"] == "bullets" and not slips[stage] else ""
        if not payload["notes"]:
            return {"answer": f"{prefix}I couldn't find that in the library documents."}
        lines = []
        for note in payload["notes"]:
            citation = f" [{note['source']}]" if note["source"] in payload["sources"] else ""
            fact = note["fact"].rstrip(".")
            lines.append(f"{prefix}{note['topic'].capitalize()}: {fact}.{citation}")
        return {"answer": "\n".join(lines)}

    return model


PROMPTS = {
    "planner": (
        'Plan one step per topic asked about in the question. Use only the supplied topic names. '
        'Return a JSON object of the form {"steps": [topic, ...]}.'
    ),
    "researcher": (
        'Use only the supplied documents. For each plan step you can answer, copy the exact topic, '
        'fact and filename. Return {"notes": [{"topic": "...", "fact": "...", "source": "..."}], '
        '"sources": ["filename", ...]} as JSON. Return empty lists when there are no matches.'
    ),
    "writer": (
        'Answer the question using only the supplied notes. For every note whose filename is in '
        'sources, state its fact and immediately cite it as [filename], using the exact filename '
        'in square brackets, for example [visit.txt]. Repeat the citation for every note, including '
        'notes from the same file. Cite only filenames in sources. Preserve fact values if you '
        'rephrase them. For format "bullets", start each line with "- ". Otherwise use ordinary prose. '
        'If there are no notes, say the information is unavailable, still using the requested format. '
        'Return {"answer": "..."} as JSON.'
    ),
}


def validate(stage, result):
    if not isinstance(result, dict):
        raise ValueError("Expected a JSON object")

    def strings(key):
        return isinstance(result[key], list) and all(isinstance(value, str) for value in result[key])

    if stage == "planner" and strings("steps"):
        return result
    if stage == "writer" and isinstance(result["answer"], str):
        return result
    if stage == "researcher" and strings("sources") and isinstance(result["notes"], list):
        if all(isinstance(note, dict) and all(isinstance(note.get(key), str)
               for key in ("topic", "fact", "source")) for note in result["notes"]):
            return result
    raise ValueError(f"Invalid result for {stage}")


def openai_settings(model_name):
    settings = {
        "model": model_name,
        "response_format": {"type": "json_object"},
        "max_completion_tokens": 512,
    }
    # These legacy chat models do not have a reasoning step.
    if not model_name.startswith(("gpt-4o", "gpt-4.1")):
        settings["reasoning_effort"] = "none"
    return settings


def openai_model(seed, settings, prompts, record_usage):
    key = os.environ.get("OPENAI_API_KEY")
    if not key:
        raise ProviderError("Set OPENAI_API_KEY to use the OpenAI provider.")

    request_options = dict(settings)
    # Keep the existing best-effort seed for legacy chat models.
    if "reasoning_effort" not in request_options:
        request_options["seed"] = seed

    def model(stage, payload):
        request = Request(
            "https://api.openai.com/v1/chat/completions",
            data=json.dumps({
                **request_options,
                "messages": [
                    {"role": "system", "content": prompts[stage]},
                    {"role": "user", "content": json.dumps(payload)},
                ],
            }).encode(),
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=30) as response:
                body = json.load(response)
        except (HTTPException, OSError) as error:
            raise ProviderError(f"OpenAI failed at {stage} ({type(error).__name__}).") from error
        except ValueError as error:
            raise MalformedReply(f"OpenAI returned a malformed {stage} reply.") from error

        usage = body.get("usage") if isinstance(body, dict) else None
        if isinstance(usage, dict):
            input_tokens = usage.get("prompt_tokens")
            output_tokens = usage.get("completion_tokens")
            if all(type(count) is int and count >= 0 for count in (input_tokens, output_tokens)):
                record_usage(input_tokens, output_tokens)

        try:
            choice = body["choices"][0]
            message = choice["message"]
            if not isinstance(message, dict):
                raise ValueError("Expected an OpenAI message object")
            reason = choice["finish_reason"]
            if message.get("refusal") or reason == "content_filter":
                raise ProviderError(f"OpenAI did not complete the {stage} response.")
            if reason != "stop":
                raise ValueError("Expected a complete OpenAI reply")
            return validate(stage, json.loads(message["content"]))
        except (ValueError, KeyError, IndexError, TypeError) as error:
            raise MalformedReply(f"OpenAI returned a malformed {stage} reply.") from error

    return model
