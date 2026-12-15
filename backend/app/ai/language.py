from __future__ import annotations

from contextvars import ContextVar
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict


class ResponsePreference(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    language: Literal["en", "he"] = "en"
    explicit: bool = False


response_preference: ContextVar[ResponsePreference] = ContextVar(
    "response_preference", default=ResponsePreference(),
)

_OVERRIDE = re.compile(
    r"\b(?:respond|reply|answer|explain|write)\s+(?:from now on\s+)?in\s+(Hebrew|English)\b"
    r"|(?:תענ[הוי]|ענה|עני|השב|השיבי|הסבר|הסבירי|כתוב|כתבי|(?:מענה|תשובה|הסבר)\s+בבקשה)\s+ב(עברית|אנגלית)",
    flags=re.IGNORECASE,
)


def select_response_language(text: str, prior: ResponsePreference | None = None) -> ResponsePreference:
    matches = list(_OVERRIDE.finditer(text))
    if matches:
        requested = next(group for group in matches[-1].groups() if group).casefold()
        return ResponsePreference(language="he" if requested in {"hebrew", "עברית"} else "en", explicit=True)
    if prior is not None and (prior.explicit or not text.strip()):
        return prior
    hebrew = len(re.findall(r"[א-ת]", text))
    latin = len(re.findall(r"[a-z]", text, flags=re.IGNORECASE))
    return ResponsePreference(language="he" if hebrew > latin else "en")


def prose_instruction(language: str) -> str:
    selected = "Hebrew" if language == "he" else "English"
    return (
        f" Write all user-facing clarification questions, explanations, recommendations and trade-offs in {selected}. "
        "Copy every named activity, room, person and resource exactly as supplied, including when the surrounding prose is in another language. "
        "Do not translate or abbreviate entity names. Keep IDs, structured values, constraint meanings and dates unchanged."
    )


def prose(english: str, hebrew: str) -> str:
    return hebrew if response_preference.get().language == "he" else english
