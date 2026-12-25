"""Sends account emails through Resend (resend.com, free tier). Set RESEND_API_KEY."""
from __future__ import annotations

import html

import httpx

from app.auth import config


class EmailNotConfigured(Exception):
    pass


def send(to: str, subject: str, text: str, link: str | None = None) -> None:
    if not config.RESEND_API_KEY:
        if config.DEV_EMAIL_LOG:
            print(f"[dev email] to={to} subject={subject} link={link}")
            return
        raise EmailNotConfigured("RESEND_API_KEY is not set")
    body = f"<p>{html.escape(text)}</p>"
    if link:
        body += f'<p><a href="{html.escape(link)}">{html.escape(link)}</a></p>'
    body += "<p>If you did not ask for this, ignore this email.</p>"
    r = httpx.post(
        "https://api.resend.com/emails",
        headers={"Authorization": f"Bearer {config.RESEND_API_KEY}"},
        json={"from": config.EMAIL_FROM, "to": [to], "subject": subject, "html": body},
        timeout=10,
    )
    r.raise_for_status()


def send_verification(to: str, token: str, judge_name: str) -> None:
    link = f"{config.APP_BASE_URL}/?verify={token}"
    text = (
        f"Someone asked to create a BailLens judge account for {judge_name} with this address. "
        "If that was you, open the link below to confirm it. The link works for 24 hours. "
        "If it was not you, do not open it."
    )
    send(to, "Confirm your BailLens judge account", text, link)
