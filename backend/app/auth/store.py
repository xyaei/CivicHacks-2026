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
        self.accounts.create_index([("judge_name", 1), ("state", 1)])
        self.tokens.create_index("hash", unique=True)
        self.tokens.create_index("expires_at", expireAfterSeconds=0)
        self.sessions.create_index("hash", unique=True)
        self.sessions.create_index("expires_at", expireAfterSeconds=0)
        self.attempts.create_index("at", expireAfterSeconds=config.IP_WINDOW_MINUTES * 60)
        self.attempts.create_index([("ip", 1), ("at", 1)])
        self.attempts.create_index([("email", 1), ("at", 1)])

    # ---- accounts ----
    def find_by_email(self, email: str):
        return self.accounts.find_one({"email": email})

    def get(self, account_id):
        return self.accounts.find_one({"_id": ObjectId(account_id) if isinstance(account_id, str) else account_id})

    def judge_claimed(self, judge_name: str, state: str, except_id=None) -> bool:
        """Whether an approved, active account already holds this judge (one account per judge)."""
        query = {"judge_name": judge_name, "state": state, "approved": True, "disabled": {"$ne": True}}
        if except_id is not None:
            query["_id"] = {"$ne": except_id}
        return self.accounts.find_one(query) is not None

    def create_account(self, email: str, password: str | None, judge_name: str | None) -> ObjectId:
        """A password of None leaves the account without one until its email link is used."""
        doc = {
            "email": email,
            "password_hash": security.hash_password(password) if password else None,
            "judge_name": judge_name,
            "email_verified": False,
            "approved": not config.REQUIRE_APPROVAL,
            "mfa_enabled": False,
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

    def latest_token(self, account_id, kind: str):
        docs = list(self.tokens.find({"account_id": account_id, "kind": kind}).sort("expires_at", -1).limit(1))
        return docs[0] if docs and docs[0]["expires_at"] >= now() else None

    def count_token_attempt(self, doc) -> int:
        self.tokens.update_one({"_id": doc["_id"]}, {"$inc": {"attempts": 1}})
        return doc.get("attempts", 0) + 1

    def use_totp_step(self, account_id, step: int) -> bool:
        result = self.accounts.update_one(
            {"_id": account_id, "$or": [{"mfa_last_step": {"$lt": step}}, {"mfa_last_step": None}]},
            {"$set": {"mfa_last_step": step}},
        )
        return result.modified_count == 1

    def use_backup_code(self, account_id, hashed: str) -> bool:
        result = self.accounts.update_one({"_id": account_id, "backup_codes": hashed}, {"$pull": {"backup_codes": hashed}})
        return result.modified_count == 1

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

    # Wrong passwords and codes per email address (kept in the same collection, which forgets
    # entries after the window, so a lock lasts at most that long).
    def note_failure(self, email: str):
        self.attempts.insert_one({"email": email, "kind": "login_fail", "at": now()})

    def failures(self, email: str) -> int:
        since = now() - timedelta(minutes=config.LOCKOUT_MINUTES)
        return self.attempts.count_documents({"email": email, "kind": "login_fail", "at": {"$gte": since}})

    def clear_failures(self, email: str):
        self.attempts.delete_many({"email": email, "kind": "login_fail"})

    def too_many_attempts(self, ip: str) -> bool:
        since = now() - timedelta(minutes=config.IP_WINDOW_MINUTES)
        return self.attempts.count_documents({"ip": ip, "at": {"$gte": since}}) >= config.IP_ATTEMPTS_PER_WINDOW
