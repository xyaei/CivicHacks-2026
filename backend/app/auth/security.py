"""Passwords, tokens, authenticator codes and encryption."""
from __future__ import annotations

import hashlib
import secrets
import string
from datetime import datetime

import httpx
import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken
from zxcvbn import zxcvbn

from app.auth import config

_hasher = PasswordHasher()  # Argon2id with the library's current recommended settings
# Used to spend the same time on unknown emails as on known ones.
_DUMMY_HASH = _hasher.hash("not a real password " + secrets.token_hex(8))


# ---- passwords ----
def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(stored: str | None, password: str) -> bool:
    try:
        return _hasher.verify(stored or _DUMMY_HASH, password) and stored is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(stored: str) -> bool:
    return _hasher.check_needs_rehash(stored)


def breached_count(password: str) -> int | None:
    """How often a password appears in known breaches (Have I Been Pwned, k-anonymity:
    only the first 5 characters of its SHA-1 leave this server). None if the check failed."""
    sha1 = hashlib.sha1(password.encode("utf-8")).hexdigest().upper()
    try:
        r = httpx.get(f"https://api.pwnedpasswords.com/range/{sha1[:5]}", timeout=3, headers={"Add-Padding": "true"})
        r.raise_for_status()
    except httpx.HTTPError:
        return None
    for line in r.text.splitlines():
        suffix, _, count = line.partition(":")
        if suffix.strip() == sha1[5:]:
            return int(count.strip() or 0)
    return 0


def password_problems(password: str, *, email: str = "", name: str = "", check_breach: bool | None = None) -> list[str]:
    """Plain-language reasons a password is not strong enough; empty if it is fine."""
    problems = []
    if len(password) < config.MIN_PASSWORD_LENGTH:
        problems.append(f"Use at least {config.MIN_PASSWORD_LENGTH} characters.")
    if len(password) > 256:
        problems.append("Use at most 256 characters.")
    hints = [p for p in [email, email.split("@")[0], *name.replace(",", " ").split(), "baillens", "judge", "court"] if p]
    result = zxcvbn(password[:100], user_inputs=hints)
    if result["score"] < 3:
        tip = result["feedback"].get("warning") or "It is too easy to guess."
        problems.append(tip if tip.endswith(".") else tip + ".")
    if check_breach if check_breach is not None else config.CHECK_BREACHED_PASSWORDS:
        if not problems and (breached_count(password) or 0) > 0:
            problems.append("This password has appeared in a data breach. Choose a different one.")
    return problems


# ---- tokens ----
def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---- authenticator (TOTP) ----
def new_totp_secret() -> str:
    return pyotp.random_base32()


def totp_uri(secret: str, email: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name="BailLens")


def totp_step(secret: str, code: str, last_step: int | None) -> int | None:
    """The time step a valid code belongs to, or None. Allows one step of clock drift and
    refuses a code from a step already used (so a seen code cannot be replayed)."""
    code = "".join(ch for ch in str(code) if ch.isdigit())
    if len(code) != 6:
        return None
    totp = pyotp.TOTP(secret)
    now = totp.timecode(datetime.now())
    for step in (now, now - 1, now + 1):
        if last_step is not None and step <= last_step:
            continue
        if secrets.compare_digest(totp.generate_otp(step), code):
            return step
    return None


# ---- backup codes ----
_ALPHABET = "".join(c for c in string.ascii_lowercase + string.digits if c not in "0o1l")


def new_backup_codes(n: int = 10) -> list[str]:
    return ["-".join("".join(secrets.choice(_ALPHABET) for _ in range(5)) for _ in range(2)) for _ in range(n)]


def normalize_backup_code(code: str) -> str:
    raw = "".join(ch for ch in str(code).lower() if ch.isalnum())
    return f"{raw[:5]}-{raw[5:]}" if len(raw) == 10 else ""


# ---- encryption at rest ----
def _fernet() -> Fernet:
    if not config.ENCRYPTION_KEY:
        raise RuntimeError("AUTH_ENCRYPTION_KEY is not set")
    return Fernet(config.ENCRYPTION_KEY.encode())


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str | None:
    try:
        return _fernet().decrypt(value.encode()).decode()
    except (InvalidToken, ValueError):
        return None
