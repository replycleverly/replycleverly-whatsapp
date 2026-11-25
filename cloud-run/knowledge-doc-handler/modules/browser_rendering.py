"""Cloudflare Browser Rendering — fetch a URL as clean Markdown.

The primary scraper for REFLINK (website) uploads. Cloudflare renders the page
in headless Chrome and converts it to Markdown, which preserves the three things
a boilerplate-stripping extractor throws away:

  * whole blocks it judges "not main content" (contact panels, "getting here"
    lists, menu/product grids) — these are exactly the customer-facing facts,
  * link TARGETS (`[Write to us](mailto:…)`) rather than just the anchor text,
  * document structure — headings, lists and tables survive as Markdown.

The downstream extraction prompt is already written for messy input ("navigation
menus, repeated headers/footers, cookie banners"), so boilerplate filtering is
Gemini's job, not the scraper's. Handing it the whole rendered page is the point.

Rendering also covers JS-only pages, which a static fetch sees as an empty shell.

Best-effort and never raises: any failure returns None so `RefLinkHandler._scrape`
falls through to trafilatura and then the Gemini url_context reader. Configure
via env:

    CLOUDFLARE_ACCOUNT_ID  - Cloudflare account id (same account as R2)
    CLOUDFLARE_API_TOKEN   - the shared account token, which must include the
                             "Browser Rendering — Edit" permission; without it
                             every call 403s and scraping quietly drops to the
                             weaker rungs (watch for the ERROR log below)

Both unset (e.g. local development) simply skips this step.

Docs: https://developers.cloudflare.com/browser-rendering/rest-api/markdown-endpoint/
"""

import logging
import os
import time

import requests

from .constants import (
    BROWSER_RENDERING_MAX_ATTEMPTS,
    BROWSER_RENDERING_RETRY_DELAY_SECONDS,
    BROWSER_RENDERING_TIMEOUT_SECONDS,
)
from .correlation import get_correlation_logger

logger = logging.getLogger(__name__)

_ENDPOINT = (
    "https://api.cloudflare.com/client/v4/accounts/{account}/browser-rendering/markdown"
)


def browser_rendering_available() -> bool:
    """True when both Browser Rendering env vars are configured."""
    return bool(
        os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
        and os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    )


def read_url_as_markdown(url: str, correlation_id: str | None = None) -> str | None:
    """
    Render `url` and return its Markdown, or None when unavailable.

    None means "could not fetch" for every reason — unconfigured, rate-limited,
    timed out, non-200, or an empty body. The caller treats all of them the same
    way: fall through to the next scraper in the ladder.
    """
    log = get_correlation_logger(logger, correlation_id)

    if not url:
        return None

    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    if not account or not token:
        log.info(
            "[browser-rendering] CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN not set; "
            "skipping render for %s (falling back to static extraction)",
            url,
        )
        return None

    endpoint = _ENDPOINT.format(account=account)
    payload = {
        "url": url,
        # networkidle0 waits for the network to settle, so client-rendered
        # content (menus, hours, contact blocks) is in the DOM before capture.
        "gotoOptions": {"waitUntil": "networkidle0"},
    }
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "User-Agent": "rc-knowledge-doc-handler/browser-rendering",
    }
    if correlation_id:
        headers["X-Correlation-Id"] = correlation_id

    for attempt in range(1, BROWSER_RENDERING_MAX_ATTEMPTS + 1):
        try:
            response = requests.post(
                endpoint,
                json=payload,
                headers=headers,
                timeout=BROWSER_RENDERING_TIMEOUT_SECONDS,
            )
        except requests.RequestException as exc:
            log.warning(
                "[browser-rendering] request failed for %s (attempt %d/%d): %s",
                url, attempt, BROWSER_RENDERING_MAX_ATTEMPTS, exc,
            )
            if attempt < BROWSER_RENDERING_MAX_ATTEMPTS:
                time.sleep(BROWSER_RENDERING_RETRY_DELAY_SECONDS)
                continue
            return None

        # 429 (rate limit) and 5xx are worth one more try; anything else is not.
        if response.status_code == 429 or response.status_code >= 500:
            log.warning(
                "[browser-rendering] HTTP %s for %s (attempt %d/%d)",
                response.status_code, url, attempt, BROWSER_RENDERING_MAX_ATTEMPTS,
            )
            if attempt < BROWSER_RENDERING_MAX_ATTEMPTS:
                time.sleep(BROWSER_RENDERING_RETRY_DELAY_SECONDS)
                continue
            return None

        if response.status_code != 200:
            # 401/403 (bad token/permission) or 400 (bad payload) — retrying
            # cannot help. Log loudly: this is a misconfiguration, and silently
            # degrading to the weaker scraper is what hid the last content loss.
            log.error(
                "[browser-rendering] HTTP %s for %s: %s",
                response.status_code, url, response.text[:300],
            )
            return None

        try:
            body = response.json()
        except ValueError as exc:
            log.error("[browser-rendering] non-JSON response for %s: %s", url, exc)
            return None

        if not body.get("success"):
            log.error(
                "[browser-rendering] API reported failure for %s: %s",
                url, str(body.get("errors"))[:300],
            )
            return None

        markdown = body.get("result")
        if not isinstance(markdown, str) or not markdown.strip():
            log.warning("[browser-rendering] empty markdown for %s", url)
            return None

        log.info(
            "[browser-rendering] rendered %s → %d chars of markdown",
            url, len(markdown),
        )
        return markdown

    return None
