"""Attacks on judge sign-up and login, each written as the attacker would try it."""
import threading

import pyotp
import pytest

from app.auth import admin, config, security
from app.routes import auth as auth_routes
from tests.test_auth import EMAIL, STRONG, enroll, env, ready_account, signup  # noqa: F401  (env is a fixture)

OTHER = "copper-meadow-violin-77"


def verify(client, token):
    return client.post("/auth/verify-email", json={"token": token})


# ---- who can claim which judge ----
def test_court_address_only_works_for_its_own_state(env):
    client, store, sent = env
    r = client.post("/auth/signup", json={"email": "ada.judge@nycourts.gov", "password": STRONG, "judge_name": "Judge, Ada", "state": "MA"})
    assert r.status_code == 400 and "MA court email" in r.json()["detail"]
    r = client.post("/auth/signup", json={"email": "ada.judge@jud.state.ma.us", "password": STRONG, "judge_name": "Judge, Ada", "state": "TX"})
    assert r.status_code == 400 and "not open" in r.json()["detail"]


@pytest.mark.parametrize("email", [
    "a.judge+second@jud.state.ma.us",        # one inbox, many accounts
    "a.judge@evil.jud.state.ma.us",          # look-alike subdomain
    "a.judge@jud.state.ma.us.evil.com",      # domain as a prefix
    "\"a judge\"@jud.state.ma.us",           # quoted local part
    "a.judge@jud.state.ma.us\nx",            # newline inside
    "a.jüdge@jud.state.ma.us",               # look-alike letter
    "a.judge@JUD.STATE.MA.US.",              # trailing dot
])
def test_tricky_addresses_are_refused(env, email):
    client, _, _ = env
    assert signup(client, email=email).status_code in (400, 422)


def test_one_approved_account_per_judge(env):
    client, store, sent = env
    ready_account(client, store, sent)  # a.judge@ holds "Judge, Ada" and is approved
    r = signup(client, email="clerk.judge@jud.state.ma.us")
    assert r.status_code == 409


def test_second_claim_confirmed_before_approval_cannot_be_approved(env):
    client, store, sent = env
    assert signup(client).status_code == 202
    first = sent[-1]
    assert signup(client, email="other.judge@jud.state.ma.us").status_code == 202
    second = sent[-1]
    verify(client, first); verify(client, second)
    a, b = store.find_by_email(EMAIL), store.find_by_email("other.judge@jud.state.ma.us")
    assert "1 other confirmed sign-up(s) name this judge" in admin.notes_for(store, a)
    assert admin.approve(store, a, checked=False)[0] is True
    ok, message = admin.approve(store, store.find_by_email("other.judge@jud.state.ma.us"), checked=False)
    assert ok is False and "already holds this judge" in message
    assert store.find_by_email("other.judge@jud.state.ma.us")["approved"] is False


def test_address_that_does_not_match_the_name_needs_a_checked_approval(env):
    client, store, sent = env
    assert signup(client, email="court.clerk@jud.state.ma.us").status_code == 202
    verify(client, sent[-1])
    account = store.find_by_email("court.clerk@jud.state.ma.us")
    assert account["review_flags"] == ["email_name_mismatch"]
    assert "address does not contain the judge's last name" in admin.notes_for(store, account)
    ok, message = admin.approve(store, account, checked=False)
    assert not ok and "--checked" in message
    assert admin.approve(store, account, checked=True)[0] is True


@pytest.mark.parametrize("email,name,expected", [
    ("kevin.maltby@jud.state.ma.us", "Maltby, Kevin", True),
    ("kmaltby@jud.state.ma.us", "Maltby, Kevin", True),
    ("k.o'brien@jud.state.ma.us", "O'Brien, Kate", True),
    ("jose.nunez@nycourts.gov", "Núñez, José", True),
    ("clerk3@jud.state.ma.us", "Maltby, Kevin", False),
    ("kevin.malt@jud.state.ma.us", "Maltby, Kevin", False),
])
def test_name_match_rule(email, name, expected):
    assert auth_routes.email_matches_name(email, name) is expected


# ---- signing up with someone else's address first ----
def test_squatter_password_never_lands_on_the_real_owners_account(env):
    client, store, sent = env
    # attacker signs up first with the judge's address and their own password, never confirms
    assert signup(client, password=OTHER, judge="Judge, Bo").status_code == 202
    attacker_link = sent[-1]
    # the real judge signs up; their link is the only one that should work now
    assert signup(client).status_code == 202
    assert verify(client, attacker_link).status_code == 400
    assert verify(client, sent[-1]).status_code == 200
    account = store.find_by_email(EMAIL)
    assert account["judge_name"] == "Judge, Ada"
    assert security.verify_password(account["password_hash"], STRONG)
    assert not security.verify_password(account["password_hash"], OTHER)


def test_confirmation_link_works_once(env):
    client, store, sent = env
    signup(client)
    assert verify(client, sent[-1]).status_code == 200
    assert verify(client, sent[-1]).status_code == 400


def test_signup_on_confirmed_address_changes_nothing(env):
    client, store, sent = env
    ready_account(client, store, sent)
    before = store.find_by_email(EMAIL)
    n = len(sent)
    assert signup(client, password=OTHER, judge="Judge, Bo").status_code == 202
    after = store.find_by_email(EMAIL)
    assert len(sent) == n and after["password_hash"] == before["password_hash"] and after["judge_name"] == "Judge, Ada"


def test_login_before_confirming_explains_only_to_the_right_password(env):
    client, store, sent = env
    signup(client)
    right = client.post("/auth/login", json={"email": EMAIL, "password": STRONG})
    wrong = client.post("/auth/login", json={"email": EMAIL, "password": OTHER})
    assert right.status_code == 403 and "Confirm" in right.json()["detail"]
    assert wrong.status_code == 401


# ---- guessing ----
def test_lock_message_does_not_reveal_who_has_an_account(env):
    client, store, sent = env
    ready_account(client, store, sent)
    for email in (EMAIL, "nobody@jud.state.ma.us"):
        for _ in range(5):
            client.post("/auth/login", json={"email": email, "password": OTHER})
    a = client.post("/auth/login", json={"email": EMAIL, "password": OTHER})
    b = client.post("/auth/login", json={"email": "nobody@jud.state.ma.us", "password": OTHER})
    assert a.status_code == b.status_code == 423 and a.json() == b.json()


def test_logging_in_again_does_not_reset_code_guesses(env):
    client, store, sent = env
    ready_account(client, store, sent)
    enroll(client)
    client.post("/auth/logout")
    # attacker knows the password: 2 wrong codes per login step, then logs in again
    for _ in range(2):
        p = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()["pending"]
        for _ in range(2):
            client.post("/auth/mfa/verify", json={"pending": p, "code": "000000"})
    p = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()["pending"]
    client.post("/auth/mfa/verify", json={"pending": p, "code": "000000"})  # fifth wrong code overall
    assert client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).status_code == 423


def test_typed_forwarded_header_does_not_dodge_the_ip_limit(env, monkeypatch):
    client, store, sent = env
    monkeypatch.delenv("VERCEL", raising=False)
    codes = [client.post("/auth/login", json={"email": f"x{i}@jud.state.ma.us", "password": OTHER},
                         headers={"x-forwarded-for": f"10.0.0.{i}"}).status_code for i in range(config.IP_ATTEMPTS_PER_WINDOW + 1)]
    assert codes[-1] == 429


def test_vercel_edge_header_is_used_on_vercel(env, monkeypatch):
    client, store, sent = env
    monkeypatch.setenv("VERCEL", "1")
    codes = [client.post("/auth/login", json={"email": f"x{i}@jud.state.ma.us", "password": OTHER},
                         headers={"x-vercel-forwarded-for": f"10.0.0.{i}"}).status_code for i in range(config.IP_ATTEMPTS_PER_WINDOW + 1)]
    assert 429 not in codes  # different real clients are counted apart


# ---- using one code twice at the same moment ----
def test_backup_code_cannot_be_used_twice_at_once(env):
    client, store, sent = env
    ready_account(client, store, sent)
    secret, codes = enroll(client)
    account = store.find_by_email(EMAIL)
    hashed = security.token_hash(codes[0])
    results = []
    threads = [threading.Thread(target=lambda: results.append(store.use_backup_code(account["_id"], hashed))) for _ in range(8)]
    [t.start() for t in threads]; [t.join() for t in threads]
    assert results.count(True) == 1


def test_authenticator_step_cannot_be_used_twice(env):
    client, store, sent = env
    ready_account(client, store, sent)
    enroll(client)
    account = store.find_by_email(EMAIL)
    step = account["mfa_last_step"] + 1
    assert store.use_totp_step(account["_id"], step) is True
    assert store.use_totp_step(account["_id"], step) is False
    assert store.use_totp_step(account["_id"], step - 5) is False


# ---- sessions ----
def test_disabled_judge_is_signed_out_everywhere(env):
    client, store, sent = env
    ready_account(client, store, sent)
    enroll(client)
    assert client.get("/auth/me").status_code == 200
    store.update(store.find_by_email(EMAIL)["_id"], {"disabled": True})
    assert client.get("/auth/me").status_code == 401
    assert client.get("/judge/me/cases").status_code == 401


def test_session_cookie_is_locked_down(env):
    client, store, sent = env
    ready_account(client, store, sent)
    r = client.post("/auth/login", json={"email": EMAIL, "password": STRONG}).json()
    secret = client.post("/auth/mfa/setup", json={"pending": r["pending"]}).json()["secret"]
    done = client.post("/auth/mfa/confirm", json={"pending": r["pending"], "code": pyotp.TOTP(secret).now()})
    cookie = done.headers["set-cookie"].lower()
    assert "httponly" in cookie and "secure" in cookie and "samesite=strict" in cookie


def test_password_alone_never_opens_the_dashboard(env):
    client, store, sent = env
    ready_account(client, store, sent)
    client.post("/auth/login", json={"email": EMAIL, "password": STRONG})
    assert client.get("/auth/me").status_code == 401
    assert client.get("/judge/me/stats").status_code == 401
