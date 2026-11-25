#!/usr/bin/env python3
"""Compare the website scraping rungs on a real URL, side by side.

Prints how much text each rung produces and which facts survive, so a scraper
change can be judged on evidence rather than on the chunk count.

    export CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=...
    venv/bin/python scripts/compare-scrapers.py https://example.com \
        --expect Parking --expect '+33' --expect 'Tarte Tatin'

Browser Rendering is skipped (not failed) when the env vars are unset.
Gemini url_context is not exercised here — it needs GEMINI_KEY and only ever
runs when both other rungs return nothing.
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import requests  # noqa: E402
import trafilatura  # noqa: E402

from modules.browser_rendering import (  # noqa: E402
    browser_rendering_available,
    read_url_as_markdown,
)


def scrape_trafilatura(url: str) -> str | None:
    """Rung 2, with the same flags ref_link_handler uses."""
    response = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=20)
    if response.status_code != 200:
        print(f"  static fetch returned HTTP {response.status_code}")
        return None
    return trafilatura.extract(
        response.text,
        url=url,
        output_format="xml",
        include_comments=False,
        include_tables=True,
        include_links=True,
        favor_recall=True,
    )


def report(label: str, text: str | None, expectations: list[str]) -> None:
    if not text:
        print(f"\n{label}: no output")
        return
    print(f"\n{label}: {len(text):,} chars")
    for needle in expectations:
        mark = "PASS" if needle in text else "MISS"
        print(f"  [{mark}] {needle}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument(
        "--expect",
        action="append",
        default=[],
        metavar="TEXT",
        help="a string that must survive scraping; repeatable",
    )
    parser.add_argument(
        "--dump",
        metavar="DIR",
        help="write each rung's raw output here for eyeballing",
    )
    args = parser.parse_args()

    outputs: dict[str, str | None] = {}

    if browser_rendering_available():
        outputs["browser_rendering"] = read_url_as_markdown(args.url)
    else:
        print("browser_rendering: skipped — CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN unset")
        outputs["browser_rendering"] = None

    outputs["trafilatura"] = scrape_trafilatura(args.url)

    for label, text in outputs.items():
        report(label, text, args.expect)
        if args.dump and text:
            path = os.path.join(args.dump, f"{label}.txt")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(text)
            print(f"  written to {path}")

    # Non-zero exit when the winning rung still loses an expected fact, so this
    # can gate a change rather than just describe one.
    best = outputs.get("browser_rendering") or outputs.get("trafilatura") or ""
    missing = [needle for needle in args.expect if needle not in best]
    if missing:
        print(f"\nFAIL — best rung is missing: {', '.join(missing)}")
        return 1
    print("\nOK — every expected fact survived the best rung")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
