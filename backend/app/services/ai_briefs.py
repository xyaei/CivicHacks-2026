import logging
import os

from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

LANG_NAMES = {"en": "English", "es": "Spanish", "pt": "Portuguese", "zh": "Chinese"}
MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
_client = None


def get_client():
    """Create the Gemini client on first use, so a missing key only breaks the AI routes."""
    global _client
    if _client is None:
        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise RuntimeError("GEMINI_API_KEY is not set")
        from google import genai

        _client = genai.Client(api_key=key)
    return _client


log = logging.getLogger(__name__)
# Tried in order. The alias keeps working when Google retires a dated model name.
FALLBACK_MODELS = [m for m in (MODEL, "gemini-flash-latest") if m]


class AIUnavailable(RuntimeError):
    """The AI service could not answer. The message is safe to show (no keys or prompts)."""


def generate(prompt: str) -> str:
    """Ask Gemini, trying the fallback model if the configured one is gone. Raises AIUnavailable."""
    last: Exception | None = None
    for model in dict.fromkeys(FALLBACK_MODELS):
        try:
            response = get_client().models.generate_content(model=model, contents=prompt)
            text = (getattr(response, "text", None) or "").strip()
            if text:
                return text
            last = RuntimeError("empty answer")
        except RuntimeError as e:  # no key
            raise AIUnavailable(str(e)) from e
        except Exception as e:  # the Google client raises its own error types (bad key, quota, unknown model)
            last = e
            code = getattr(e, "code", None) or getattr(e, "status_code", None)
            log.warning("Gemini call failed with model %s: %s %s", model, type(e).__name__, code)
            if code not in (404, "404", "NOT_FOUND"):
                break
    code = getattr(last, "code", None) or getattr(last, "status_code", None)
    detail = (getattr(last, "message", None) or str(last) or "").splitlines()[0][:160]
    raise AIUnavailable(f"The AI service is unavailable ({type(last).__name__}{f' {code}' if code else ''}: {detail})")


def language_name(code: str | None) -> str:
    return LANG_NAMES.get((code or "en").strip().lower(), "English")


def generate_comparison_brief(judge: str, row: dict, language: str | None = None) -> dict:
    """Plain-language explanation of one judge-vs-peers comparison the server computed itself."""
    ratio = round(row["your"] / row["peers"], 2) if row.get("peers") else None
    prompt = f"""
You explain bail statistics to the public. Write 3 short, neutral sentences in {language_name(language)}.

Judge: {judge}
Charge: {row["category"]}
This judge's median bond: ${row["your"]:,.0f} across {row["yourCount"]} cases
Other judges' median bond for the same charge: ${row["peers"]:,.0f} across {row["peerCount"]} cases
Ratio: {ratio if ratio is not None else "not defined (other judges' median is $0)"}

Rules:
- Describe only the comparison above. Do not guess at reasons and do not call it bias.
- Say that this data does not include case details such as prior record, flight risk or
  the defendant's circumstances, which can explain differences.
- Mention the number of cases.
"""
    text = generate(prompt)
    return {
        "judge": judge,
        "charge": row["category"],
        "judge_median": row["your"],
        "peer_median": row["peers"],
        "judge_cases": row["yourCount"],
        "peer_cases": row["peerCount"],
        "ratio": ratio,
        "ai_summary": text,
    }
