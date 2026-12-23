"""Team tools for judge accounts.

  python -m app.auth.admin list                 accounts and their status
  python -m app.auth.admin approve EMAIL        let a confirmed account log in
  python -m app.auth.admin disable EMAIL        block an account and end its sessions
  python -m app.auth.admin reset-2fa EMAIL      make the judge set up their authenticator again
"""
import sys

from app import db as dbmod
from app.auth.store import AuthStore


def main(argv: list[str]) -> int:
    if dbmod.db is None:
        print("MongoDB is not connected. Set MONGODB_URI in backend/.env.")
        return 1
    store = AuthStore(dbmod.db)
    store.ensure_indexes()
    if not argv or argv[0] == "list":
        for a in store.accounts.find({}, {"password_hash": 0, "mfa_secret": 0, "mfa_secret_pending": 0, "backup_codes": 0}):
            flags = [k for k in ("email_verified", "approved", "mfa_enabled", "disabled") if a.get(k)]
            print(f"{a['email']:40} {a['judge_name']:30} {', '.join(flags) or 'new'}")
        return 0
    if len(argv) != 2:
        print(__doc__)
        return 1
    command, email = argv[0], argv[1].strip().lower()
    account = store.find_by_email(email)
    if not account:
        print(f"No account for {email}")
        return 1
    if command == "approve":
        if not account.get("email_verified"):
            print("Not approved: this email address has not been confirmed yet.")
            return 1
        store.update(account["_id"], {"approved": True})
    elif command == "disable":
        store.update(account["_id"], {"disabled": True})
        store.end_all_sessions(account["_id"])
    elif command == "reset-2fa":
        store.update(account["_id"], {"mfa_enabled": False}, unset={"mfa_secret": "", "backup_codes": "", "mfa_last_step": ""})
        store.end_all_sessions(account["_id"])
    else:
        print(__doc__)
        return 1
    print(f"{command}: done for {email}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
