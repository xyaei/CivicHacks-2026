"""Public judge lookup and the signed-in judge's own dashboard."""
from fastapi import APIRouter, Depends, Query

from app.routes.analytics import _judge_stats
from app.routes.auth import current_account
from app.cache import ttl_cache
from app.services.judge_cases import judge_cases, judge_profile

router = APIRouter(tags=["judges"])


@router.get("/analytics/judge-cases")
def public_judge_cases(
    judge: str = Query(..., max_length=120),
    state: str = Query("MA", max_length=2),
    date_range: str = Query("all"),
    page: int = Query(1, ge=1, le=10000),
    page_size: int = Query(25, ge=1, le=100),
):
    """One judge's cases, newest first: court, charge, bail, status and certification.
    Public court records; defendant names are never included."""
    return judge_cases(judge, state, date_range, page, page_size)


@router.get("/analytics/judge-profile")
def public_judge_profile(judge: str = Query(..., min_length=2, max_length=120), state: str = Query("MA")):
    """Courts a judge sits in and the period their records cover. Public, no defendant data."""
    return _profile(judge, state)


@ttl_cache(600)
def _profile(judge: str, state: str):
    return judge_profile(judge, state)


@router.get("/judge/me/stats")
def my_stats(date_range: str = Query("all"), account=Depends(current_account)):
    """The signed-in judge's bail decisions next to their court peers. The judge comes from
    the session, never from the request, so no one can open another judge's dashboard."""
    state = account.get("state", "MA")
    return {**_judge_stats(account["judge_name"], date_range, state), "judge": account["judge_name"], "state": state}


@router.get("/judge/me/cases")
def my_cases(page: int = Query(1, ge=1, le=10000), date_range: str = Query("all"), account=Depends(current_account)):
    return judge_cases(account["judge_name"], account.get("state", "MA"), date_range, page, 25)
