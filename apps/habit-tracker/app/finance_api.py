"""User route for Money's real numbers, read from Sure.

Read-only and never a 5xx for a Sure problem: the answer says whether Sure is connected, and
carries Sure's error (with the last good numbers, marked stale, when there are any) so the app
can show it in place.
"""

from __future__ import annotations

from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, Request

from app.clock import request_now
from app.schemas import FinanceAnalyticsRead, FinanceRead
from app.services import finance, finance_analytics

router = APIRouter(prefix="/api/v1/finance", tags=["finance"])


@router.get("", response_model=FinanceRead)
def finance_summary(request: Request, refresh: bool = False) -> dict:
    """Net worth, assets, what is owed, each account's balance and when Sure last synced."""
    settings = request.app.state.settings
    return finance.summary(
        request.app.state.sure_factory(),
        request.app.state.finance_cache,
        now=request_now(request),
        refresh=refresh,
        public_url=settings.sure_public_url,
    )


@router.get("/analytics", response_model=FinanceAnalyticsRead)
def finance_analytics_view(
    request: Request,
    months: int = Query(finance_analytics.DEFAULT_MONTHS, ge=1, le=finance_analytics.MAX_MONTHS),
    refresh: bool = False,
) -> dict:
    """Where the spending goes: by month, week and category, income, payees, limits."""
    settings = request.app.state.settings
    now = request_now(request)
    return finance_analytics.analytics(
        request.app.state.sure_factory(),
        request.app.state.finance_analytics_cache,
        now=now,
        today=now.astimezone(ZoneInfo(settings.timezone)).date(),
        months=months,
        refresh=refresh,
        public_url=settings.sure_public_url,
    )
