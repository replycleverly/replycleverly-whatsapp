# ---------------------------------------------------------------------------
# modules/content_type_refresh.py
# ---------------------------------------------------------------------------
# After extraction writes new `extracted_content_type` chunks and marks a doc
# SUCCESS, the rc-widget-websocket worker's per-team allowed-content-types cache
# (a Durable Object that caches the DISTINCT list in storage) is now stale — it
# only ever loads from the DB once and returns the cached array forever until it
# is explicitly refreshed. Nothing else invalidates it, so a team that indexes
# its first content-typed knowledge would keep classifying `content_type = null`
# (and fall back to vector search) until the cache is rebuilt.
#
# This fires the worker's refresh endpoint so the next question can classify the
# new content types. Best-effort: the chunks are already saved and the doc is
# already SUCCESS, so a refresh failure must NEVER fail the pipeline — it only
# means the widget picks up the new types a little later (on its own next miss
# or a later upload's refresh).
#
# Required env:
#   WIDGET_WORKER_URL — base URL of the rc-widget-websocket worker (https://…)
#   RC_API_KEY        — shared secret, sent as the X-RC-API-KEY header (must
#                       match the worker's RC_API_KEY)
# ---------------------------------------------------------------------------

import logging
import os
import urllib.error
import urllib.request

from .correlation import get_correlation_logger

logger = logging.getLogger(__name__)

# Matches workers/rc-widget-websocket/utils/rc-api-key.ts (RC_API_KEY_HEADER).
RC_API_KEY_HEADER = "X-RC-API-KEY"


def refresh_team_content_types(
    team_id: str | None,
    correlation_id: str | None = None,
) -> None:
    """Ask the widget worker to rebuild its allowed-content-types cache for a team.

    Best-effort and never raises: any failure is logged and swallowed so the
    already-committed extraction result is unaffected.
    """
    log = get_correlation_logger(logger, correlation_id)

    if not team_id:
        log.warning("[content-types-refresh] no team_id; skipping refresh")
        return

    base = os.environ.get("WIDGET_WORKER_URL", "").strip().rstrip("/")
    api_key = os.environ.get("RC_API_KEY", "").strip()
    if not base or not api_key:
        # Not configured (e.g. local without the worker): leave the worker to
        # rebuild its own cache on a later miss. Nothing else to do.
        log.warning(
            "[content-types-refresh] WIDGET_WORKER_URL/RC_API_KEY not set; "
            "skipping refresh for team=%s",
            team_id,
        )
        return

    url = f"{base}/team-metadata/{team_id}/refresh-allowed-content-types"
    # Identify the caller so the widget worker's logs can confirm the refresh
    # was triggered by the Cloud Run extraction engine (see the matching log in
    # workers/rc-widget-websocket/src/index.ts). The correlation id, when set,
    # lets a refresh log line be tied back to the extraction run that fired it.
    headers = {
        RC_API_KEY_HEADER: api_key,
        "User-Agent": "rc-knowledge-doc-handler/content-type-refresh",
        "X-RC-Source": "cloud-run-extraction",
    }
    if correlation_id:
        headers["X-Correlation-Id"] = correlation_id

    req = urllib.request.Request(
        url=url,
        data=b"",  # POST with empty body — the team is taken from the path.
        headers=headers,
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            # urllib raises HTTPError for non-2xx, so reaching here is success.
            log.info(
                "[content-types-refresh] refreshed team=%s status=%s",
                team_id, res.status,
            )
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:300]
        log.error(
            "[content-types-refresh] refresh rejected for team=%s: %s %s",
            team_id, exc.code, body,
        )
    except Exception as exc:
        log.error(
            "[content-types-refresh] refresh failed for team=%s: %s",
            team_id, exc,
        )
