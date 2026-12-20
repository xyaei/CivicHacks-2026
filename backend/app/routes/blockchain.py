"""Read-only proxy to the BailLens audit server (avoids CORS in the browser).

Nothing here writes to the chain. Certifying records happens in the blockchain/ worker,
which needs its own API key.
"""
import os

import httpx
from fastapi import APIRouter, HTTPException

BLOCKCHAIN_BASE = os.getenv("BLOCKCHAIN_API_URL", "http://localhost:3000").rstrip("/")
HTTP_TIMEOUT = 10.0

router = APIRouter(prefix="/blockchain", tags=["blockchain"])


async def _get(path: str):
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
            r = await client.get(f"{BLOCKCHAIN_BASE}{path}")
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Audit server is unreachable.")
    try:
        body = r.json()
    except ValueError:
        body = {"error": r.text}
    if r.status_code != 200:
        raise HTTPException(status_code=r.status_code, detail=body.get("error") or "Request failed")
    return body


@router.get("/verify/{record_id}")
async def verify_record(record_id: str):
    """{ status: verified | mismatch | pending | untrusted | not_found | onchain_only, ... }"""
    return await _get(f"/verify/{record_id}")


@router.get("/tx/{record_id}")
async def record_transaction(record_id: str):
    return await _get(f"/tx/{record_id}")


@router.get("/fund-status")
async def fund_status():
    return await _get("/fund-status")
