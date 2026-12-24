"""The assistant and AI briefs: model fallback and clean errors instead of a 500."""
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import app
from app.routes import chat as chat_routes
from app.services import ai_briefs

client = TestClient(app)


class GoogleError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def fake_client(behaviour, available=()):
    calls = []

    def generate_content(model, contents):
        calls.append(model)
        return behaviour(model)

    def list_models():
        return [SimpleNamespace(name=f"models/{n}", supported_actions=["generateContent"]) for n in available]

    return SimpleNamespace(models=SimpleNamespace(generate_content=generate_content, list=list_models)), calls


def test_retired_model_falls_back_to_the_alias(monkeypatch):
    def behaviour(model):
        if model == "gemini-flash-latest":
            return SimpleNamespace(text="Median bail is $5K.")
        raise GoogleError(404, "models/old is not found")

    client_obj, calls = fake_client(behaviour)
    monkeypatch.setattr(ai_briefs, "get_client", lambda: client_obj)
    monkeypatch.setattr(ai_briefs, "FALLBACK_MODELS", ["old-model", "gemini-flash-latest"])
    monkeypatch.setattr(ai_briefs, "_discovered", None)
    assert ai_briefs.generate("q") == "Median bail is $5K."
    assert calls == ["old-model", "gemini-flash-latest"]


def test_bad_key_gives_503_with_a_reason(monkeypatch):
    def behaviour(model):
        raise GoogleError(400, "API key not valid. Please pass a valid API key.")

    client_obj, calls = fake_client(behaviour)
    monkeypatch.setattr(ai_briefs, "get_client", lambda: client_obj)
    monkeypatch.setattr(chat_routes, "_facts", lambda: "{}")
    r = client.post("/api/chat", json={"question": "hi", "language": "en"})
    assert r.status_code == 503
    assert "API key not valid" in r.json()["detail"]
    assert len(calls) == 1  # no point trying other models with a bad key


def test_missing_key_gives_503(monkeypatch):
    monkeypatch.setattr(ai_briefs, "_client", None)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(chat_routes, "_facts", lambda: "{}")
    r = client.post("/api/chat", json={"question": "hi", "language": "en"})
    assert r.status_code == 503


def test_chat_answers_when_the_database_is_down(monkeypatch):
    client_obj, _ = fake_client(lambda model: SimpleNamespace(text="I do not have that data."))
    monkeypatch.setattr(ai_briefs, "get_client", lambda: client_obj)

    def down(*a, **k):
        raise RuntimeError("database down")

    monkeypatch.setattr("app.routes.analytics._summary", down)
    monkeypatch.setattr(chat_routes, "detect_judge_outliers", down)
    r = client.post("/api/chat", json={"question": "median bail?", "language": "en"})
    assert r.status_code == 200
    assert r.json()["response"] == "I do not have that data."


def test_when_every_named_model_is_gone_the_newest_flash_is_found(monkeypatch):
    def behaviour(model):
        if model == "gemini-3.5-flash":
            return SimpleNamespace(text="Found it.")
        raise GoogleError(404, f"models/{model} is not found")

    client_obj, calls = fake_client(behaviour, available=["gemini-2.0-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.6-pro"])
    monkeypatch.setattr(ai_briefs, "get_client", lambda: client_obj)
    monkeypatch.setattr(ai_briefs, "_discovered", None)
    monkeypatch.setattr(ai_briefs, "FALLBACK_MODELS", ["gemini-2.5-flash", "gemini-flash-latest"])
    assert ai_briefs.generate("q") == "Found it."
    assert calls == ["gemini-2.5-flash", "gemini-flash-latest", "gemini-3.5-flash"]
    assert ai_briefs._discovered == "gemini-3.5-flash"
