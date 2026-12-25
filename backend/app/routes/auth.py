"""Judge accounts.

Sign-up:  POST /auth/signup -> email link -> POST /auth/verify-email -> (team approval)
Login:    POST /auth/login -> POST /auth/mfa/setup + /auth/mfa/confirm (first time)
                           or POST /auth/mfa/verify (authenticator code or backup code)
Session:  httpOnly cookie; GET /auth/me, POST /auth/logout

Every failure on the login path returns the same message, so the API never reveals whether
an email has an account.
"""
from __future__ import annotations

import os
import re
import unicodedata

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.auth import config, mailer, security
from app.auth.store import AuthStore, now

router = APIRouter(prefix="/auth", tags=["auth"])

WRONG_LOGIN = "Email or password is incorrect."
# Plain addresses only: no "+tag" aliases (one inbox could otherwise open many accounts),
# no quotes or other characters a court address would not have.
EMAIL_RE = re.compile(r"^([a-z0-9](?:[a-z0-9._'-]{0,62}[a-z0-9])?)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$")
LOCKED = "Too many wrong tries for this account. Wait 15 minutes, then try again."


def get_store() -> AuthStore:
    from app import db as dbmod

    if dbmod.db is None:
        raise HTTPException(503, "Judge accounts are unavailable: the database is not connected.")
    store = AuthStore(dbmod.db)
    return store


def client_ip(request: Request) -> str:
    # X-Forwarded-For can be typed by anyone, so it is only trusted on Vercel, whose edge sets
    # x-vercel-forwarded-for / x-real-ip itself. Elsewhere the socket address is used.
    if os.getenv("VERCEL"):
        for header in ("x-vercel-forwarded-for", "x-real-ip"):
            value = request.headers.get(header, "").split(",")[0].strip()
            if value:
                return value
    return request.client.host if request.client else "unknown"


def rate_limited(store: AuthStore, request: Request, kind: str):
    ip = client_ip(request)
    if store.too_many_attempts(ip):
        raise HTTPException(429, "Too many attempts from this network. Try again in 15 minutes.")
    store.note_attempt(ip, kind)


def set_session_cookie(response: Response, token: str):
    response.set_cookie(
        config.SESSION_COOKIE,
        token,
        max_age=config.SESSION_HOURS * 3600,
        httponly=True,
        secure=not config.INSECURE_COOKIES,
        samesite="strict",
        path="/",
    )


def _letters(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in text.lower() if ch.isascii() and ch.isalpha())


def email_matches_name(email: str, judge_name: str) -> bool:
    """Whether the part of the address before @ contains the judge's last name (records list
    judges as "Last, First"). Court formats differ (first.last, initial + last), so a miss is
    only flagged for the person approving the account, never blocked."""
    last = _letters(judge_name.split(",")[0])
    return len(last) >= 2 and last in _letters(email.split("@")[0])


def judge_names(state: str) -> set[str]:
    from app.routes.analytics import _judges

    try:
        return {j for j in _judges(state, "all") if j}
    except Exception:
        return set()


# ---- request bodies ----
class SignupBody(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)
    judge_name: str = Field(max_length=120)
    state: str = Field(default="MA", max_length=2)


class EmailToken(BaseModel):
    token: str = Field(max_length=200)


class LoginBody(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)


class PendingBody(BaseModel):
    pending: str = Field(max_length=200)


class CodeBody(PendingBody):
    code: str = Field(default="", max_length=20)


class PasswordCheck(BaseModel):
    password: str = Field(max_length=256)
    email: str = Field(default="", max_length=254)
    judge_name: str = Field(default="", max_length=120)


# ---- sign-up ----
@router.get("/config")
def auth_config():
    return {"email_domains": config.EMAIL_DOMAINS, "state_domains": config.STATE_DOMAINS, "min_password_length": config.MIN_PASSWORD_LENGTH, "requires_approval": config.REQUIRE_APPROVAL}


@router.post("/password-check")
def password_check(body: PasswordCheck):
    """Strength feedback for the sign-up form (no breach lookup, so it stays fast)."""
    problems = security.password_problems(body.password, email=body.email, name=body.judge_name, check_breach=False)
    return {"ok": not problems, "problems": problems}


@router.post("/signup", status_code=202)
def signup(body: SignupBody, request: Request, store: AuthStore = Depends(get_store)):
    rate_limited(store, request, "signup")
    email = body.email.strip().lower()
    match = EMAIL_RE.fullmatch(email)
    if not match or match.group(2) not in config.EMAIL_DOMAINS:
        raise HTTPException(400, "Use your court email address (" + ", ".join("@" + d for d in config.EMAIL_DOMAINS) + ").")
    state = body.state.upper()
    domains = config.STATE_DOMAINS.get(state, [])
    if match.group(2) not in domains:
        if not domains:
            raise HTTPException(400, "Judge accounts are not open for this state yet.")
        raise HTTPException(400, f"For {state} judges, use your {state} court email address (" + ", ".join("@" + d for d in domains) + ").")
    if body.judge_name not in judge_names(state):
        raise HTTPException(400, "Choose your name from the list of judges for your state.")
    if store.judge_claimed(body.judge_name, state):
        raise HTTPException(409, "An account for this judge already exists. If it is not yours, contact the BailLens team.")
    problems = security.password_problems(body.password, email=email, name=body.judge_name)
    if problems:
        raise HTTPException(400, " ".join(problems))

    accepted = {"status": "check_email", "message": "If this address can sign up, we sent it a confirmation link."}
    # The password, name and state ride on the email link and are only saved when it is
    # clicked, so someone who signs up with another person's address first cannot leave their
    # own password on the account the real owner later confirms.
    details = {
        "password_hash": security.hash_password(body.password),
        "judge_name": body.judge_name,
        "state": state,
        "review_flags": [] if email_matches_name(email, body.judge_name) else ["email_name_mismatch"],
    }
    existing = store.find_by_email(email)
    if existing:
        if not existing.get("email_verified"):
            store.delete_tokens(existing["_id"], "verify_email")
            _send_verification(store, existing["_id"], email, details)
        return accepted  # same answer either way, so sign-up does not reveal who has an account
    account_id = store.create_account(email, None, None)
    _send_verification(store, account_id, email, details)
    return accepted


def _send_verification(store: AuthStore, account_id, email: str, details: dict):
    token = store.issue_token("verify_email", account_id, config.VERIFY_EMAIL_HOURS * 60, details=details)
    try:
        mailer.send_verification(email, token, details["judge_name"])
    except mailer.EmailNotConfigured:
        raise HTTPException(503, "Sign-up email is not set up on this server yet.")
    except Exception:
        raise HTTPException(502, "Could not send the confirmation email. Try again in a few minutes.")


@router.post("/verify-email")
def verify_email(body: EmailToken, store: AuthStore = Depends(get_store)):
    doc = store.find_token("verify_email", body.token)
    if not doc:
        raise HTTPException(400, "This link is invalid or has expired. Sign up again to get a new one.")
    details = doc.get("details") or {}
    if not details.get("password_hash"):
        raise HTTPException(400, "This link is invalid or has expired. Sign up again to get a new one.")
    account = store.get(doc["account_id"])
    if not account or account.get("email_verified"):
        store.delete_token(doc)
        raise HTTPException(400, "This link is invalid or has expired. Sign up again to get a new one.")
    if store.judge_claimed(details["judge_name"], details["state"]):
        store.delete_token(doc)
        raise HTTPException(409, "An account for this judge already exists. If it is not yours, contact the BailLens team.")
    store.update(doc["account_id"], {**details, "email_verified": True})
    store.delete_tokens(doc["account_id"], "verify_email")
    account = store.get(doc["account_id"])
    return {"verified": True, "needs_approval": not account.get("approved")}


# ---- login ----
@router.post("/login")
def login(body: LoginBody, request: Request, store: AuthStore = Depends(get_store)):
    rate_limited(store, request, "login")
    email = body.email.strip().lower()
    # Wrong passwords and wrong codes are counted per address, whether or not it has an account,
    # so the lock message does not reveal which addresses are registered.
    if store.failures(email) >= config.MAX_FAILED_LOGINS:
        raise HTTPException(423, LOCKED)
    account = store.find_by_email(email)
    if account and not account.get("email_verified"):
        # The password is still on the unopened email link; tell its owner to open that first.
        pending = store.latest_token(account["_id"], "verify_email")
        if security.verify_password(pending and (pending.get("details") or {}).get("password_hash"), body.password):
            raise HTTPException(403, "Confirm your email address first. Check your inbox for the link.")
        store.note_failure(email)
        raise HTTPException(401, WRONG_LOGIN)
    if not security.verify_password(account and account.get("password_hash"), body.password) or account.get("disabled"):
        store.note_failure(email)
        raise HTTPException(401, WRONG_LOGIN)

    if security.needs_rehash(account["password_hash"]):
        store.update(account["_id"], {"password_hash": security.hash_password(body.password)})
    if not account.get("approved"):
        raise HTTPException(403, "Your account is waiting for approval by the BailLens team.")

    store.delete_tokens(account["_id"], "mfa_pending")
    stage = "verify" if account.get("mfa_enabled") else "setup"
    pending = store.issue_token("mfa_pending", account["_id"], config.PENDING_MFA_MINUTES, stage=stage)
    return {"next": f"mfa_{stage}", "pending": pending}


def _pending(store: AuthStore, token: str, stage: str):
    doc = store.find_token("mfa_pending", token)
    if not doc or doc.get("stage") != stage:
        raise HTTPException(401, "Your login step expired. Start again.")
    account = store.get(doc["account_id"])
    # Logging in again for a fresh step does not reset the count: wrong codes add to the
    # same per-address limit as wrong passwords.
    if account and store.failures(account["email"]) >= config.MAX_FAILED_LOGINS:
        store.delete_token(doc)
        raise HTTPException(423, LOCKED)
    if store.count_token_attempt(doc) > config.MAX_PENDING_ATTEMPTS:
        store.delete_token(doc)
        raise HTTPException(401, "Too many wrong codes. Start again.")
    if not account or account.get("disabled"):
        raise HTTPException(401, "Your login step expired. Start again.")
    return doc, account


@router.post("/mfa/setup")
def mfa_setup(body: PendingBody, store: AuthStore = Depends(get_store)):
    doc, account = _pending(store, body.pending, "setup")
    secret = security.new_totp_secret()
    store.update(account["_id"], {"mfa_secret_pending": security.encrypt(secret)})
    return {"otpauth_uri": security.totp_uri(secret, account["email"]), "secret": secret}


@router.post("/mfa/confirm")
def mfa_confirm(body: CodeBody, request: Request, response: Response, store: AuthStore = Depends(get_store)):
    rate_limited(store, request, "mfa")
    doc, account = _pending(store, body.pending, "setup")
    secret = security.decrypt(account.get("mfa_secret_pending") or "")
    step = secret and security.totp_step(secret, body.code, None)
    if not step:
        store.note_failure(account["email"])
        raise HTTPException(400, "That code did not match. Check your phone's time is automatic and try the newest code.")
    codes = security.new_backup_codes()
    store.update(
        account["_id"],
        {
            "mfa_enabled": True,
            "mfa_secret": account["mfa_secret_pending"],
            "mfa_last_step": step,
            "backup_codes": [security.token_hash(c) for c in codes],
            "mfa_enabled_at": now(),
        },
        unset={"mfa_secret_pending": ""},
    )
    store.delete_token(doc)
    store.clear_failures(account["email"])
    set_session_cookie(response, store.create_session(account["_id"], client_ip(request), request.headers.get("user-agent", "")))
    return {"ok": True, "backup_codes": codes, "judge_name": account["judge_name"]}


@router.post("/mfa/verify")
def mfa_verify(body: CodeBody, request: Request, response: Response, store: AuthStore = Depends(get_store)):
    rate_limited(store, request, "mfa")
    doc, account = _pending(store, body.pending, "verify")
    secret = security.decrypt(account.get("mfa_secret") or "")
    step = secret and security.totp_step(secret, body.code, account.get("mfa_last_step"))
    used_backup = False
    # Both updates only succeed if nothing used the same code first, so two requests sent at
    # once with one code cannot both get in.
    if step and store.use_totp_step(account["_id"], step):
        pass
    else:
        code = security.normalize_backup_code(body.code)
        hashed = code and security.token_hash(code)
        if not hashed or not store.use_backup_code(account["_id"], hashed):
            store.note_failure(account["email"])
            raise HTTPException(400, "That code did not match.")
        used_backup = True
    store.delete_token(doc)
    store.clear_failures(account["email"])
    set_session_cookie(response, store.create_session(account["_id"], client_ip(request), request.headers.get("user-agent", "")))
    left = len(account.get("backup_codes") or []) - (1 if used_backup else 0)
    return {"ok": True, "judge_name": account["judge_name"], "backup_codes_left": left}


# ---- session ----
def current_account(bl_session: str | None = Cookie(default=None), store: AuthStore = Depends(get_store)):
    account = store.session_account(bl_session)
    if not account:
        raise HTTPException(401, "Please log in.")
    return account


@router.get("/me")
def me(account=Depends(current_account)):
    return {
        "email": account["email"],
        "judge_name": account["judge_name"],
        "state": account.get("state", "MA"),
        "backup_codes_left": len(account.get("backup_codes") or []),
    }


@router.post("/logout")
def logout(response: Response, bl_session: str | None = Cookie(default=None), store: AuthStore = Depends(get_store)):
    store.end_session(bl_session)
    response.delete_cookie(config.SESSION_COOKIE, path="/")
    return {"ok": True}
