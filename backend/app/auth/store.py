"""MongoDB storage for judge accounts, one-time tokens, sessions and login attempts.

Secrets are never stored in readable form: passwords as Argon2 hashes, tokens and backup
codes as SHA-256 hashes, authenticator secrets encrypted with AUTH_ENCRYPTION_KEY.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from bson import ObjectId

from app.auth import config, security


def now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)  # Mongo stores naive UTC


class AuthStore:
    def __init__(self, db):
        self.accounts = db["judge_accounts"]
        self.tokens = db["auth_tokens"]
        self.sessions = db["judge_sessions"]
        self.attempts = db["auth_attempts"]

    def ensure_indexes(self):
        self.accounts.create_index("email", unique=True)
        self.tokens.create_index("hash", unique=True)
        self.tokens.create_index("expires_at", expireAfterSeconds=0)
        self.sessions.create_index("hash", unique=True)
        self.sessions.create_index("expires_at", expireAfterSeconds=0)
        self.attempts.create_index("at", expireAfterSeconds=config.IP_WINDOW_MINUTES * 60)
        self.attempts.create_index([("ip", 1), ("at", 1)])

    # ---- accounts ----
    def find_by_email(self, email: str):
        return self.accounts.find_one({"email": email})

    def get(self, account_id):
        return self.accounts.find_one({"_id": ObjectId(account_id) if isinstance(account_id, str) else account_id})

    def create_account(self, email: str, password: str, judge_name: str) -> ObjectId:
        doc = {
            "email": email,
            "password_hash": security.hash_password(password),
            "judge_name": judge_name,
            "email_verified": False,
            "approved": not config.REQUIRE_APPROVAL,
            "mfa_enabled": False,
            "failed_logins": 0,
            "locked_until": None,
            "created_at": now(),
        }
        return self.accounts.insert_one(doc).inserted_id

    def update(self, account_id, fields: dict, unset: dict | None = None):
        change = {"$set": fields}
        if unset:
            change["$unset"] = unset
        self.accounts.update_one({"_id": account_id}, change)

    # ---- one-time tokens (email verification, pending 2FA step) ----
    def issue_token(self, kind: str, account_id, minutes: int, **extra) -> str:
        token = security.new_token()
        self.tokens.insert_one({
            "hash": security.token_hash(token),
            "kind": kind,
            "account_id": account_id,
            "attempts": 0,
            "expires_at": now() + timedelta(minutes=minutes),
            **extra,
        })
        return token

    def find_token(self, kind: str, token: str):
        doc = self.tokens.find_one({"hash": security.token_hash(token or ""), "kind": kind})
        if not doc or doc["expires_at"] < now():
            return None
        return doc

    def count_token_attempt(self, doc) -> int:
        self.tokens.update_one({"_id": doc["_id"]}, {"$inc": {"attempts": 1}})
        return doc.get("attempts", 0) + 1

    def delete_token(self, doc):
        self.tokens.delete_one({"_id": doc["_id"]})

    def delete_tokens(self, account_id, kind: str):
        self.tokens.delete_many({"account_id": account_id, "kind": kind})

    # ---- sessions ----
    def create_session(self, account_id, ip: str, user_agent: str) -> str:
        token = security.new_token()
        self.sessions.insert_one({
            "hash": security.token_hash(token),
            "account_id": account_id,
            "created_at": now(),
            "expires_at": now() + timedelta(hours=config.SESSION_HOURS),
            "ip": ip,
            "user_agent": (user_agent or "")[:200],
        })
        return token

    def session_account(self, token: str | None):
        if not token:
            return None
        s = self.sessions.find_one({"hash": security.token_hash(token)})
        if not s or s["expires_at"] < now():
            return None
        account = self.get(s["account_id"])
        if not account or account.get("disabled") or not account.get("mfa_enabled"):
            return None
        return account

    def end_session(self, token: str | None):
        if token:
            self.sessions.delete_one({"hash": security.token_hash(token)})

    def end_all_sessions(self, account_id):
        self.sessions.delete_many({"account_id": account_id})

    # ---- rate limits ----
    def note_attempt(self, ip: str, kind: str):
        self.attempts.insert_one({"ip": ip, "kind": kind, "at": now()})

    def too_many_attempts(self, ip: str) -> bool:
        since = now() - timedelta(minutes=config.IP_WINDOW_MINUTES)
        return self.attempts.count_documents({"ip": ip, "at": {"$gte": since}}) >= config.IP_ATTEMPTS_PER_WINDOW
