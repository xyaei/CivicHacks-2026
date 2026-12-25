"""Team tools for judge accounts.

  python -m app.auth.admin list                    accounts, their status and anything to check
  python -m app.auth.admin approve EMAIL           let a confirmed account log in
  python -m app.auth.admin approve EMAIL --checked approve one whose address does not look like the judge's name,
                                                   after confirming it in the court's own staff directory
  python -m app.auth.admin disable EMAIL           block an account and end its sessions
  python -m app.auth.admin reset-2fa EMAIL         make the judge set up their authenticator again

Approving is the step that confirms who someone is: a court address only shows they work at a
court. Check the name against the court's directory, or call the court, before approving.
"""
import sys

from app import db as dbmod
from app.auth.store import AuthStore

NOTES = {"email_name_mismatch": "address does not contain the judge's last name"}


def notes_for(store: AuthStore, account: dict) -> list[str]:
    notes = [NOTES.get(f, f) for f in account.get("review_flags") or []]
    if account.get("judge_name") and store.judge_claimed(account["judge_name"], account.get("state", "MA"), except_id=account["_id"]):
        notes.append("another approved account already holds this judge")
    others = store.accounts.count_documents({
        "judge_name": account.get("judge_name"), "state": account.get("state", "MA"),
        "email_verified": True, "_id": {"$ne": account["_id"]},
    })
    if account.get("judge_name") and others:
        notes.append(f"{others} other confirmed sign-up(s) name this judge")
    return notes


def approve(store: AuthStore, account: dict, checked: bool) -> tuple[bool, str]:
    if not account.get("email_verified"):
        return False, "Not approved: this email address has not been confirmed yet."
    if store.judge_claimed(account["judge_name"], account.get("state", "MA"), except_id=account["_id"]):
        return False, "Not approved: another approved account already holds this judge. Disable that one first if it is wrong."
    if "email_name_mismatch" in (account.get("review_flags") or []) and not checked:
        return False, ("Not approved yet: the address does not contain the judge's last name. Confirm in the court's "
                       "staff directory (or by phone) that it belongs to the judge, then run approve again with --checked.")
    store.update(account["_id"], {"approved": True})
    return True, "approve: done"


def main(argv: list[str]) -> int:
    if dbmod.db is None:
        print("MongoDB is not connected. Set MONGODB_URI in backend/.env.")
        return 1
    store = AuthStore(dbmod.db)
    store.ensure_indexes()
    if not argv or argv[0] == "list":
        for a in store.accounts.find({}, {"password_hash": 0, "mfa_secret": 0, "mfa_secret_pending": 0, "backup_codes": 0}):
            flags = [k for k in ("email_verified", "approved", "mfa_enabled", "disabled") if a.get(k)]
            line = f"{a['email']:40} {str(a.get('judge_name') or '-'):30} {a.get('state', '-'):3} {', '.join(flags) or 'new'}"
            notes = notes_for(store, a)
            print(line + (f"   CHECK: {'; '.join(notes)}" if notes else ""))
        return 0
    checked = "--checked" in argv
    argv = [a for a in argv if a != "--checked"]
    if len(argv) != 2:
        print(__doc__)
        return 1
    command, email = argv[0], argv[1].strip().lower()
    account = store.find_by_email(email)
    if not account:
        print(f"No account for {email}")
        return 1
    if command == "approve":
        ok, message = approve(store, account, checked)
        print(message)
        return 0 if ok else 1
    if command == "disable":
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
