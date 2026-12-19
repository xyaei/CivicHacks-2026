"""Proxy to Solana blockchain API (avoids CORS)."""
import os

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.services.aggregations import lookup_case

BLOCKCHAIN_BASE = os.getenv("BLOCKCHAIN_API_URL", "http://45.77.109.231:3000")
HTTP_TIMEOUT = 2.5

router = APIRouter(prefix="/blockchain", tags=["blockchain"])

# Hardcoded record_id -> signature for verify (returned when record_id is in this map).
VERIFY_KNOWN = {
    "MA-9084402": "57rkk7Sera3NSE5v5a3GPs6sRaM3aQcE14Szd5hwjzJrVh66xU8jjFKrxLSLHuqMBQxVQ1cEePaPQUwa8rTMJM6h",
    "MA-9085065": "5ufUDTvh8MqjvtzLrTuQMqYrNJ2WeVAZKtr2wqaTas5ixEAyhfYpjQ9s3xoFVpwa1EzZXa2pjJNukcBuigk7mm7S",
    "MA-9085342": "3hdeoeNQ7Pc2btFUa4hEurvSH7V6YJskEiQ6SfgsEBRaQKUHsQGCn9pcSJaK82EnWioHwKEaU5d1HzGK5gJqdBGs",
    "MA-9085344": "34m8H2xbnb3HSYouzy1QVdJAz8iHjx9q4T5QKFPGp5paA3PdQkFoH2UNeTp8T3NXbRsypA8cShrr2xa73UyMc41V",
    "MA-9087195": "5E4K7eDfn8vxggP8LimiDoys6sPpVxjjAJVb4txaRRxKg75JPfK2P2DjnPu6jJQisq1PUbEFiPAUH1dzZnGTCcvW",
}

_client: httpx.AsyncClient | None = None


def _http() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=HTTP_TIMEOUT)
    return _client


def stored_signature(record_id: str) -> str:
    try:
        doc = lookup_case(record_id)
    except Exception:
        doc = None
    if not doc:
        return VERIFY_KNOWN.get(record_id, "")
    return (doc.get("solana_tx") or doc.get("solana_hash") or VERIFY_KNOWN.get(record_id, "") or "").strip()


async def _get(path: str, error_detail: str = "Request failed"):
    r = await _http().get(f"{BLOCKCHAIN_BASE}{path}")
    if r.status_code != 200:
        try:
            err = r.json()
            msg = err.get("error") or err.get("message") or r.text
        except Exception:
            msg = r.text or error_detail
        raise HTTPException(status_code=r.status_code, detail=msg)
    return r.json()


@router.get("/verify/{record_id}")
async def verify_record(record_id: str):
    signature = stored_signature(record_id)
    if signature:
        timestamp = ""
        try:
            doc = lookup_case(record_id)
            timestamp = (doc or {}).get("file_date") or ""
        except Exception:
            pass
        return {"record_id": record_id, "signature": signature, "timestamp": timestamp}
    try:
        return await _get(f"/verify/{record_id}", "Verify failed")
    except Exception:
        return {"record_id": record_id, "signature": "", "timestamp": "", "available": False}


@router.get("/fund-status")
async def fund_status():
    try:
        data = await _get("/fund-status", "Fund status failed")
        if isinstance(data, dict):
            data["available"] = True
            return data
        return {"available": False}
    except Exception:
        return {"available": False}


class LogRecordBody(BaseModel):
    record_id: str
    data: dict


@router.post("/log-record")
async def log_record(body: LogRecordBody):
    r = await _http().post(
        f"{BLOCKCHAIN_BASE}/log-record",
        json={"record_id": body.record_id, "data": body.data},
    )
    if r.status_code != 200:
        raise HTTPException(status_code=r.status_code, detail=r.text or "Log failed")
    return r.json() if r.content else {}
