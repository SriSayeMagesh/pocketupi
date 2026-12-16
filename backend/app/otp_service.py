"""Cryptographic 6-digit Email/Mobile OTP generation, expiry, attempt limits, and optional SMTP delivery."""

import hashlib
import hmac
import os
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

# target_key (lowercase email or mobile) -> record
_OTP_STORE: dict[str, dict] = {}

OTP_TTL_SECONDS = 180
MAX_OTP_ATTEMPTS = 3


def _hash_otp(otp: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{otp}".encode("utf-8")).hexdigest()


def _send_real_smtp_email(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    """Attempt real SMTP delivery if SMTP_HOST, SMTP_USER, and SMTP_PASS env vars are configured."""
    host = os.getenv("SMTP_HOST", "").strip()
    user = os.getenv("SMTP_USER", "").strip()
    password = os.getenv("SMTP_PASS", "").strip()
    port = int(os.getenv("SMTP_PORT", "587"))
    from_addr = os.getenv("SMTP_FROM", user or "no-reply@pocketupi.in")

    if not (host and user and password):
        return False

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"PocketUPI Security <{from_addr}>"
    msg["To"] = to_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    with smtplib.SMTP(host, port, timeout=6) as server:
        server.starttls()
        server.login(user, password)
        server.send_message(msg)
    return True


def create_and_dispatch_otp(target: str, purpose: str = "LOGIN", recipient_name: str = "User") -> dict:
    """Generate a random 6-digit OTP, store salted hash with 3-min TTL, and send via SMTP or simulated inbox."""
    key = target.strip().lower()
    otp = f"{secrets.randbelow(900000) + 100000}"
    salt = secrets.token_hex(8)
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(seconds=OTP_TTL_SECONDS)

    _OTP_STORE[key] = {
        "otp_hash": _hash_otp(otp, salt),
        "salt": salt,
        "purpose": purpose,
        "attempts": 0,
        "expires_at": expires_at,
        "created_at": now,
    }

    subject = f"PocketUPI Verification Code: {otp}"
    text_body = (
        f"Hello {recipient_name},\n\n"
        f"Your one-time verification code for PocketUPI ({purpose}) is: {otp}\n"
        f"This code expires in 3 minutes. Do not share it with anyone.\n\n"
        f"- PocketUPI Security & Compliance Team"
    )
    html_body = (
        f"<div style='font-family:sans-serif;padding:16px;border:1px solid #e2e8f0;border-radius:12px;'>"
        f"<h2 style='color:#065f46;margin:0 0 8px;'>PocketUPI Security Verification</h2>"
        f"<p>Hello {recipient_name},</p>"
        f"<p>Use this 6-digit OTP to verify your <strong>{purpose}</strong> request:</p>"
        f"<div style='font-size:28px;font-weight:800;letter-spacing:6px;color:#0f172a;padding:12px 0;'>{otp}</div>"
        f"<p style='color:#64748b;font-size:12px;'>Valid for 3 minutes. Never share your OTP with anyone.</p>"
        f"</div>"
    )

    sent_real_email = False
    if "@" in key:
        try:
            sent_real_email = _send_real_smtp_email(key, subject, html_body, text_body)
        except Exception:
            sent_real_email = False

    response = {
        "status": "OTP_SENT",
        "target": key,
        "delivery_mode": "SMTP_REAL_EMAIL" if sent_real_email else "SIMULATED_INBOX",
        "expires_in_seconds": OTP_TTL_SECONDS,
        "message": (
            f"Verification OTP sent to {key} via email."
            if sent_real_email
            else f"OTP dispatched to simulated inbox for {key} (SMTP not configured)."
        ),
    }
    if not sent_real_email:
        response["inbox_preview"] = {
            "from": "PocketUPI Security <security@pocketupi.in>",
            "to": key,
            "subject": subject,
            "otp": otp,
            "body": text_body,
            "received_at": now.isoformat(),
        }
    return response


def verify_dispatched_otp(target: str, otp_input: str) -> tuple[bool, str]:
    """Verify a submitted 6-digit OTP against salted hash, expiry, and attempt limits."""
    key = target.strip().lower()
    record = _OTP_STORE.get(key)
    if not record:
        return False, "No active OTP found. Please request a new OTP."

    now = datetime.now(timezone.utc)
    if now > record["expires_at"]:
        _OTP_STORE.pop(key, None)
        return False, "OTP expired. Please request a new code."

    if record["attempts"] >= MAX_OTP_ATTEMPTS:
        _OTP_STORE.pop(key, None)
        return False, "Maximum OTP attempts exceeded. Request a new OTP."

    record["attempts"] += 1
    expected = record["otp_hash"]
    actual = _hash_otp(otp_input.strip(), record["salt"])
    if hmac.compare_digest(expected, actual):
        _OTP_STORE.pop(key, None)
        return True, "Verified"

    remaining = MAX_OTP_ATTEMPTS - record["attempts"]
    return False, f"Incorrect OTP. {remaining} attempt(s) remaining."
