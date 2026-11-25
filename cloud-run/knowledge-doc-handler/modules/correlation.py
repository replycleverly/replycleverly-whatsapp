import logging
from typing import Any, Mapping
from uuid import uuid4

from flask import g, has_request_context, request


class CorrelationLoggerAdapter(logging.LoggerAdapter):
    """Prefixes log messages with the request correlationId."""

    def process(self, msg, kwargs):
        correlation_id = self.extra.get("correlation_id", "-")
        return f"[correlationId={correlation_id}] {msg}", kwargs


def _extract_payload_correlation_id(payload: Any) -> str | None:
    if not isinstance(payload, dict):
        return None

    raw = payload.get("correlationId")
    if not raw:
        raw = payload.get("correlation_id")

    if isinstance(raw, str) and raw.strip():
        return raw.strip()

    return None


def ensure_correlation_id(payload: Any = None) -> str:
    """Return request correlationId from payload or generate a new one."""
    if has_request_context():
        existing = getattr(g, "correlation_id", None)
        if isinstance(existing, str) and existing.strip():
            return existing.strip()

    correlation_id = _extract_payload_correlation_id(payload)

    if not correlation_id and has_request_context() and request.is_json:
        parsed_payload = request.get_json(silent=True)
        correlation_id = _extract_payload_correlation_id(parsed_payload)

    if not correlation_id:
        correlation_id = str(uuid4())

    if has_request_context():
        g.correlation_id = correlation_id

    return correlation_id


def get_correlation_logger(
    base_logger: logging.Logger,
    correlation_id: str | None = None,
) -> CorrelationLoggerAdapter:
    resolved_correlation_id = correlation_id or ensure_correlation_id()
    return CorrelationLoggerAdapter(base_logger, {"correlation_id": resolved_correlation_id})


def with_correlation_id(
    payload: Mapping[str, Any],
    correlation_id: str | None = None,
) -> dict[str, Any]:
    body = dict(payload)
    body["correlationId"] = correlation_id or ensure_correlation_id()
    return body
