"""Settings for judge accounts. Everything comes from the environment."""
import os

# Only addresses at these court domains can sign up. Check them against each court's real
# addresses before launch; add more with JUDGE_EMAIL_DOMAINS (comma separated).
EMAIL_DOMAINS = [
    d.strip().lower()
    for d in os.getenv("JUDGE_EMAIL_DOMAINS", "jud.state.ma.us,nycourts.gov,pacourts.us").split(",")
    if d.strip()
]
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
