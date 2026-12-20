import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

BACKEND_DIR = Path(__file__).resolve().parent.parent

# Where dropped-in exports (for example Civera CourtDocs CSV downloads) are picked up.
INBOX_DIR = Path(os.getenv("INGEST_INBOX_DIR", BACKEND_DIR / "ingest_data" / "inbox"))
# Raw copies of everything collected, kept so any record can be traced to its source file.
ARCHIVE_DIR = Path(os.getenv("INGEST_ARCHIVE_DIR", BACKEND_DIR / "ingest_data" / "archive"))
# Dry-run output.
DRY_RUN_DIR = Path(os.getenv("INGEST_DRY_RUN_DIR", BACKEND_DIR / "ingest_data" / "dry_run"))

# Defendant names are dropped unless this is explicitly turned off.
REDACT_DEFENDANT_NAMES = os.getenv("REDACT_DEFENDANT_NAMES", "true").lower() != "false"

# Polite HTTP settings.
USER_AGENT = os.getenv(
    "INGEST_USER_AGENT",
    "BailLensBot/0.1 (civic research; contact: set INGEST_CONTACT_EMAIL)",
)
CONTACT_EMAIL = os.getenv("INGEST_CONTACT_EMAIL", "")
MIN_SECONDS_BETWEEN_REQUESTS = float(os.getenv("INGEST_MIN_SECONDS_BETWEEN_REQUESTS", "5"))
HTTP_TIMEOUT = float(os.getenv("INGEST_HTTP_TIMEOUT", "60"))

# Sites that do not allow automated collection. The fetcher refuses them outright.
#   masscourts.org: CAPTCHA-protected; Trial Court Rule XIV Rule 4 bars bulk distribution,
#   and the portal terms prohibit "data scraping". Use a Rule 3 compiled data request instead.
BLOCKED_DOMAINS = {
    d.strip().lower()
    for d in os.getenv("INGEST_BLOCKED_DOMAINS", "masscourts.org,www.masscourts.org").split(",")
    if d.strip()
}
