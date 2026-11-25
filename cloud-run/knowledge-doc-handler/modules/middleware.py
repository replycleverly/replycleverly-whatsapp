# ---------------------------------------------------------------------------
# middleware.py
# ---------------------------------------------------------------------------
# Flask middleware functions that can be registered on any Blueprint via
# Blueprint.before_request().
#
# Authentication strategy:
#   The webhook caller must include the header:
#       x-webhook-key: <secret>
#   The expected secret is read from the WEBHOOK_SECRET_KEY environment variable.
#   Requests with a missing or mismatched key are rejected with 401 before the
#   route handler is invoked.
# ---------------------------------------------------------------------------

import hmac
import logging
import os

from flask import jsonify, request

from .correlation import ensure_correlation_id, get_correlation_logger, with_correlation_id

logger = logging.getLogger(__name__)


def require_webhook_key():
    """
    Before-request guard that enforces x-webhook-key authentication.

    Compares the incoming header value against WEBHOOK_SECRET_KEY using a
    constant-time HMAC comparison (hmac.compare_digest) to prevent timing
    attacks that could leak the secret through response-time differences.

    Registration example (on a Blueprint):
        blueprint.before_request(require_webhook_key)

    Returns:
        None if the key is valid — Flask continues to the route handler.
        401 JSON response if the key is missing or does not match.
        500 JSON response if WEBHOOK_SECRET_KEY is not configured (server
        misconfiguration — do not reveal details to the caller).
    """
    correlation_id = ensure_correlation_id()
    correlation_logger = get_correlation_logger(logger, correlation_id)

    expected_key = os.environ.get("WEBHOOK_SECRET_KEY", "").strip()

    # Guard against a misconfigured server — the route must never be reachable
    # without a secret configured, because every request would pass validation.
    if not isinstance(expected_key, str) or expected_key.strip() == "":
        correlation_logger.error(
            "[auth] WEBHOOK_SECRET_KEY is not configured - rejecting all requests")
        return jsonify(with_correlation_id({
            "status":  "error",
            "message": "Webhook authentication is not configured on this server",
        }, correlation_id)), 500

    incoming_key = request.headers.get("x-webhook-key", "").strip()

    # Reject immediately if the header is absent — avoids the compare_digest call
    if not incoming_key:
        correlation_logger.warning(
            "[auth] rejected - x-webhook-key header is missing")
        return jsonify(with_correlation_id({
            "status":  "error",
            "message": "Missing auth header",
        }, correlation_id)), 401

    # Constant-time comparison — prevents timing side-channel attacks.
    # hmac.compare_digest requires both operands to be the same type (str or bytes).
    keys_match = hmac.compare_digest(
        incoming_key.encode("utf-8"),
        expected_key.encode("utf-8"),
    )

    if not keys_match:
        correlation_logger.warning(
            "[auth] rejected - x-webhook-key does not match")
        return jsonify(with_correlation_id({
            "status":  "error",
            "message": "Invalid auth header",
        }, correlation_id)), 401

    # Key is valid — return None so Flask proceeds to the route handler
    return None
