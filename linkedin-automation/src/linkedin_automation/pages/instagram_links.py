"""Resolve a published Instagram post from its profile and visible post details."""

import re
import time
from datetime import datetime
from urllib.parse import urljoin, urlparse

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram_hashtags import read_caption


def post_url(value: str, base: str = "https://www.instagram.com/") -> str | None:
    url = urlparse(urljoin(base, value))
    if url.scheme != "https" or url.hostname not in {"instagram.com", "www.instagram.com"}:
        return None
    match = re.fullmatch(r"/(?:[A-Za-z0-9_.]+/)?(p|reel)/([A-Za-z0-9_-]+)/?", url.path)
    return f"https://www.instagram.com/{match[1]}/{match[2]}/" if match else None


def own_profile_url(page: Page) -> str | None:
    # The account link is outside the main feed, where suggested profile links also appear.
    links = (
        page.locator("a[href]:not(main a)")
        .filter(has=page.locator('img[alt$="\'s profile picture"]'))
        .filter(visible=True)
    )
    for link in links.all():
        url = urlparse(urljoin(page.url, link.get_attribute("href") or ""))
        if url.hostname in {"instagram.com", "www.instagram.com"} and re.fullmatch(
            r"/[A-Za-z0-9_.]+/", url.path
        ):
            return f"https://www.instagram.com{url.path}"
    return None


def require_own_profile(page: Page, expected_handle: str) -> None:
    """Fail closed before a feed reply if the saved login is another account."""
    expected = expected_handle.strip().lstrip("@").lower()
    if not re.fullmatch(r"[a-z0-9_.]{1,30}", expected):
        raise ValueError("Invalid expected Instagram account")
    profile = own_profile_url(page)
    actual = urlparse(profile).path.strip("/").lower() if profile else ""
    if actual != expected:
        raise WorkflowError(
            f"Instagram is not verified as @{expected}. "
            "Reconnect that account in Accounts before replying."
        )


def resolve_post_url(
    page: Page, profile_url: str, caption: str, published_after: float, timeout_ms: int = 30_000,
    *, published_before: float | None = None, path_kind: str = "p",
) -> str | None:
    """Read only. Require a unique match by owner, post timestamp, and exact caption."""
    if published_before is None:
        published_before = time.time() + 5
    deadline = time.monotonic() + timeout_ms / 1000
    lookup = page.context.new_page()
    matches = []
    profile_path = urlparse(profile_url).path
    try:
        grid_url = urljoin(profile_url, "reels/") if path_kind == "reel" else profile_url
        lookup.goto(grid_url, wait_until="domcontentloaded", timeout=timeout_ms)
        links = lookup.locator(f'main a[href*="/{path_kind}/"]').filter(visible=True)
        links.first.wait_for(state="visible", timeout=min(timeout_ms, 15_000))
        candidates = list(
            dict.fromkeys(
                filter(
                    None,
                    (
                        post_url(href, profile_url)
                        for href in links.evaluate_all(
                            'els => els.map(el => el.getAttribute("href"))'
                        )
                    ),
                )
            )
        )[:12]
        for candidate in candidates:
            remaining = int((deadline - time.monotonic()) * 1000)
            if remaining <= 0:
                return None
            lookup.goto(candidate, wait_until="domcontentloaded", timeout=min(remaining, 8000))
            # The timestamp link belongs to the post itself. Comment timestamps have
            # different destinations, and a caption can contain a later timestamp.
            post_path = urlparse(candidate).path
            dated_link = profile_path.rstrip("/") + post_path
            time_selector = f'a[href="{dated_link}"] time[datetime]'
            if path_kind == "reel":
                time_selector += f', a[href="{post_path}"] time[datetime]'
            timestamp = lookup.locator(time_selector).filter(visible=True).first
            timestamp.wait_for(timeout=min(remaining, 5000))
            value = timestamp.get_attribute("datetime") or ""
            posted_at = datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
            if not published_after - 5 <= posted_at <= published_before:
                continue
            root = lookup.locator('main, [role="dialog"]').filter(has=timestamp).last
            if path_kind == "reel" and not root.locator(f'a[href="{profile_path}"]').count():
                continue
            if " ".join(caption.split()) == " ".join(read_caption(root).split()):
                matches.append(candidate)
                if len(matches) > 1:
                    return None
        return matches[0] if matches else None
    except (PlaywrightError, ValueError):
        return None
    finally:
        lookup.close()
