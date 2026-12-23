import os
from pathlib import Path

from pymongo import MongoClient
import certifi
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

MONGODB_URI = os.getenv("MONGODB_URI")
MONGODB_DB = os.getenv("MONGODB_DB", "bailinfo")
MONGODB_CASES_COLLECTION = os.getenv("MONGODB_CASES_COLLECTION", "cases")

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
        db = client[MONGODB_DB]
        bail_collection = db[MONGODB_CASES_COLLECTION]
        from app.indexes import ensure_indexes

        for problem in ensure_indexes(bail_collection):
            print(f"MongoDB index not created: {problem}")
        try:
            from app.auth.store import AuthStore

            AuthStore(db).ensure_indexes()
        except Exception as exc:
            print(f"Judge account indexes not created: {exc}")
    except Exception as exc:
        print(f"MongoDB unavailable, analytics will fall back to CSV: {exc}")
        client = None
        db = None
        bail_collection = None
