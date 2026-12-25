"""Judge accounts: sign-up, email confirmation, approval, 2FA, sessions and the attacks they stop."""
import mongomock
import pyotp
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app.auth import config
from app.auth.store import AuthStore
from app.main import app
from app.routes import auth as auth_routes
from app.routes import judges as judge_routes

STRONG = "violet-harbor-lantern-42"
EMAIL = "a.judge@jud.state.ma.us"


@pytest.fixture
def env(monkeypatch):
    db = mongomock.MongoClient()["bailinfo"]
    store = AuthStore(db)
    store.ensure_indexes()
    sent = []
    monkeypatch.setattr(config, "ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(config, "CHECK_BREACHED_PASSWORDS", False)
    monkeypatch.setattr(config, "REQUIRE_APPROVAL", True)
    monkeypatch.setattr(auth_routes.mailer, "send_verification", lambda to, token, name: sent.append(token))
    monkeypatch.setattr(auth_routes, "judge_names", lambda state: {"Judge, Ada", "Judge, Bo"})
    monkeypatch.setattr(judge_routes, "_judge_stats", lambda judge, dr, st: {"judge": judge, "bailComparison": []})
    app.dependency_overrides[auth_routes.get_store] = lambda: store
    client = TestClient(app, base_url="https://testserver")  # https so the Secure cookie is sent back
    yield client, store, sent
    app.dependency_overrides.clear()


def signup(client, email=EMAIL, password=STRONG, judge="Judge, Ada"):
    return client.post("/auth/signup", json={"email": email, "password": password, "judge_name": judge, "state": "MA"})


def ready_account(client, store, sent):
    assert signup(client).status_code == 202
    assert client.post("/auth/verify-email", json={"token": sent[-1]}).json()["needs_approval"] is True
    store.update(store.find_by_email(EMAIL)["_id"], {"approved": True})


def enroll(client):
    r = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    assert r["next"] == "mfa_setup"
    secret = client.post("/auth/mfa/setup", json={"pending": r["pending"]}).json()["secret"]
    done = client.post("/auth/mfa/confirm", json={"pending": r["pending"], "code": pyotp.TOTP(secret).now()})
    assert done.status_code == 200, done.text
    return secret, done.json()["backup_codes"]


def test_signup_rules(env):
    client, store, sent = env
    assert signup(client, email="someone@gmail.com").status_code == 400
    assert "court email" in signup(client, email="someone@gmail.com").json()["detail"]
    assert signup(client, password="password123456").status_code == 400
    assert signup(client, password="short1!").status_code == 400
    assert signup(client, judge="Not, A Judge").status_code == 400
    assert signup(client).status_code == 202
    assert signup(client).json() == signup(client, email="other@jud.state.ma.us").json()  # no account enumeration


def test_full_flow_and_session(env):
    client, store, sent = env
    signup(client)
    assert client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).status_code == 403  # email not confirmed
    client.post("/auth/verify-email", json={"token": sent[-1]})
    r = client.post("/auth/login", json={"email": EMAIL, "password": STRONG})
    assert r.status_code == 403 and "approval" in r.json()["detail"]
    store.update(store.find_by_email(EMAIL)["_id"], {"approved": True})
    secret, codes = enroll(client)
    assert len(codes) == 10
    me = client.get("/auth/me").json()
    assert me["judge_name"] == "Judge, Ada" and me["backup_codes_left"] == 10
    # the dashboard always shows the signed-in judge, whatever the request asks for
    assert client.get("/judge/me/stats", params={"judge": "Judge, Bo"}).json()["judge"] == "Judge, Ada"
    client.post("/auth/logout")
    assert client.get("/auth/me").status_code == 401
    assert client.get("/judge/me/stats").status_code == 401


def test_secrets_are_not_stored_readably(env):
    client, store, sent = env
    ready_account(client, store, sent)
    secret, codes = enroll(client)
    doc = store.find_by_email(EMAIL)
    blob = str(doc)
    assert STRONG not in blob and secret not in blob and not any(c in blob for c in codes)
    assert doc["password_hash"].startswith("$argon2id$")
    assert STRONG not in str(list(store.sessions.find())) and sent[-1] not in str(list(store.tokens.find()))


def test_second_login_code_replay_and_backup_codes(env):
    client, store, sent = env
    ready_account(client, store, sent)
    secret, codes = enroll(client)
    client.post("/auth/logout")

    p = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    assert p["next"] == "mfa_verify"
    code = pyotp.TOTP(secret).now()
    # the code from enrollment's time step was already used, so a fresh step is needed; simulate by
    # resetting the last step to an older one, then use the code once
    store.update(store.find_by_email(EMAIL)["_id"], {"mfa_last_step": 0})
    assert client.post("/auth/mfa/verify", json={"pending": p["pending"], "code": code}).status_code == 200
    client.post("/auth/logout")
    p2 = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    assert client.post("/auth/mfa/verify", json={"pending": p2["pending"], "code": code}).status_code == 400  # replay refused

    assert client.post("/auth/mfa/verify", json={"pending": p2["pending"], "code": codes[0].upper()}).json()["backup_codes_left"] == 9
    client.post("/auth/logout")
    p3 = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    assert client.post("/auth/mfa/verify", json={"pending": p3["pending"], "code": codes[0]}).status_code == 400  # used once only


def test_wrong_login_looks_the_same_and_locks_after_five(env):
    client, store, sent = env
    ready_account(client, store, sent)
    unknown = client.post("/auth/login", json={"email": "nobody@jud.state.ma.us", "password": STRONG})
    wrong = client.post("/auth/login", json={"email": EMAIL, "password": "wrong-password-123"})
    assert unknown.status_code == wrong.status_code == 401 and unknown.json() == wrong.json()
    for _ in range(4):
        client.post("/auth/login", json={"email": EMAIL, "password": "wrong-password-123"})
    locked = client.post("/auth/login", json={"email": EMAIL, "password": STRONG})
    assert locked.status_code == 423


def test_guessing_codes_ends_the_login_step(env):
    client, store, sent = env
    ready_account(client, store, sent)
    enroll(client)
    client.post("/auth/logout")
    p = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    for _ in range(5):
        client.post("/auth/mfa/verify", json={"pending": p["pending"], "code": "000000"})
    # five wrong codes lock the address, so the step ends and a fresh login does not help
    assert client.post("/auth/mfa/verify", json={"pending": p["pending"], "code": "000000"}).status_code in (401, 423)
    assert client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).status_code == 423
    # skipping straight to verify without a pending step does nothing
    assert client.post("/auth/mfa/verify", json={"pending": "made-up", "code": "123456"}).status_code == 401


def test_password_check_feedback(env):
    client, _, _ = env
    assert client.post("/auth/password-check", json={"password": "Judge2025!"}).json()["ok"] is False
    assert client.post("/auth/password-check", json={"password": STRONG}).json()["ok"] is True


def test_public_judge_cases_has_no_names(monkeypatch):
    from app.services import judge_cases as jc

    db = mongomock.MongoClient()["bailinfo"]
    db.cases.insert_many([
        {"record_id": "MA-1", "state": "MA", "judge": "Judge, Ada", "file_date": "2025-01-02", "bond": "1000", "defendant_name": "Secret Person"},
        {"record_id": "MA-2", "state": "MA", "judge": "Judge, Ada", "file_date": "2025-03-02", "bond": None, "solana_status": "certified"},
        {"record_id": "MA-3", "state": "MA", "judge": "Judge, Bo", "file_date": "2025-03-02", "bond": 5},
    ])
    monkeypatch.setattr(jc, "_require_collection", lambda: db.cases)
    monkeypatch.setattr(jc, "case_match", lambda dr, st, default_days=None: {"state": st})
    out = jc.judge_cases("Judge, Ada", "MA")
    assert out["total"] == 2 and [c["record_id"] for c in out["cases"]] == ["MA-2", "MA-1"]
    assert out["cases"][1]["bond"] == 1000.0 and out["cases"][0]["bond"] is None and out["cases"][0]["certified"]
    assert "Secret" not in str(out)
