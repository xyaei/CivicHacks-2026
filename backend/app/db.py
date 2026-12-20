import os
from pathlib import Path

from pymongo import MongoClient
import certifi
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

MONGODB_URI = os.getenv("MONGODB_URI")

# Names must match the cluster: database = "bailinfo", collection = "cases"
client = None
db = None
bail_collection = None

if MONGODB_URI:
    try:
        # Use certifi's CA bundle so TLS validation succeeds on macOS/Linux
        client = MongoClient(
            MONGODB_URI,
            tlsCAFile=certifi.where(),
            serverSelectionTimeoutMS=5000,
        )
        client.admin.command("ping")
        db = client["bailinfo"]
        bail_collection = db["cases"]
        for field in ("file_date", "judge", "crime_committed", "id", "solana_tx", "court_division", "state", "record_id", "canonical_county"):
            bail_collection.create_index(field)
    except Exception as exc:
        print(f"MongoDB unavailable, analytics will fall back to CSV: {exc}")
        client = None
        db = None
        bail_collection = None
