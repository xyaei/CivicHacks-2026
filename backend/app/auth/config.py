"""Settings for judge accounts. Everything comes from the environment."""
import os

# Which court email domains can sign up for which state's judges. A court address only counts
# for its own state, so a New York court address cannot claim a Massachusetts judge. Check them
# against each court's real addresses before launch. Override with JUDGE_STATE_DOMAINS, written
# like "MA:jud.state.ma.us,NY:nycourts.gov,PA:pacourts.us" (a state can be listed more than once).
STATE_DOMAINS: dict[str, list[str]] = {}
for _pair in os.getenv("JUDGE_STATE_DOMAINS", "MA:jud.state.ma.us,NY:nycourts.gov,PA:pacourts.us").split(","):
    _state, _, _domain = _pair.strip().partition(":")
    if _state and _domain:
        STATE_DOMAINS.setdefault(_state.strip().upper(), []).append(_domain.strip().lower())
EMAIL_DOMAINS = sorted({d for ds in STATE_DOMAINS.values() for d in ds})

# New accounts wait for a team member to approve them (python -m app.auth.admin approve EMAIL),
# because a court address alone does not prove someone is the judge they name.
REQUIRE_APPROVAL = os.getenv("AUTH_REQUIRE_APPROVAL", "true").lower() != "false"
# Fernet key that encrypts authenticator secrets at rest. Make one with:
#   python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
ENCRYPTION_KEY = os.getenv("AUTH_ENCRYPTION_KEY", "")
APP_BASE_URL = os.getenv("APP_BASE_URL", "http://localhost:5173").rstrip("/")
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")
EMAIL_FROM = os.getenv("AUTH_EMAIL_FROM", "BailLens <onboarding@resend.dev>")
# Local development only: print email links to the console instead of sending them.
DEV_EMAIL_LOG = os.getenv("AUTH_DEV_EMAIL_LOG", "false").lower() == "true"
# Cookies are Secure (HTTPS only) unless this is set for local http development.
INSECURE_COOKIES = os.getenv("AUTH_INSECURE_COOKIES", "false").lower() == "true"
CHECK_BREACHED_PASSWORDS = os.getenv("AUTH_CHECK_BREACHED_PASSWORDS", "true").lower() != "false"

SESSION_HOURS = 12
SESSION_COOKIE = "bl_session"
VERIFY_EMAIL_HOURS = 24
PENDING_MFA_MINUTES = 10
MAX_PENDING_ATTEMPTS = 5
MAX_FAILED_LOGINS = 5
LOCKOUT_MINUTES = 15
IP_ATTEMPTS_PER_WINDOW = 30
IP_WINDOW_MINUTES = 15
MIN_PASSWORD_LENGTH = 12
