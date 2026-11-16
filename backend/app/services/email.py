"""Outgoing email (password reset links).

With SMTP_HOST set, mail goes out through that server. Without it, a development server writes the message to its log,
so the reset flow can be tried locally; a production server logs only that nothing was sent (never the link).
"""

import logging
import smtplib
from email.message import EmailMessage

from app.config import Settings

log = logging.getLogger("aura_economics.email")


def send_email(settings: Settings, to: str, subject: str, body: str) -> None:
    """Sends one plain-text email. Failures are logged, never raised: this runs after the response has been sent."""
    if not settings.smtp_host:
        if settings.is_production:
            log.error("SMTP_HOST is not set, so an email (%s) was not sent", subject)
        else:
            log.warning("Email not configured (SMTP_HOST is empty). This email would have been sent:\nTo: %s\nSubject: %s\n\n%s",
                        to, subject, body)  # fmt: skip
        return
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
            if settings.smtp_starttls:
                smtp.starttls()
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password or "")
            smtp.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        log.error("Could not send an email (%s): %s", subject, type(exc).__name__)
