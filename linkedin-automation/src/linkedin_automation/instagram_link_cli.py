"""Find a confirmed Instagram post whose local record is missing its permalink."""

import argparse
import json
from datetime import datetime
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.pages.instagram import InstagramLoginPage
from linkedin_automation.pages.instagram_links import own_profile_url, resolve_post_url


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile-dir", type=Path, required=True)
    parser.add_argument("--post-file", type=Path, required=True)
    args = parser.parse_args()
    try:
        post = json.loads(args.post_file.read_text(encoding="utf-8-sig"))
        if post["platform"] != "instagram" or post["status"] != "published":
            return 1
        published_at = datetime.fromisoformat(post["publishedAt"].replace("Z", "+00:00"))
        if published_at.tzinfo is None:
            return 1
        settings = Settings(args.profile_dir, platform="instagram", channel="chrome", headless=True,
                            navigation_timeout_ms=15_000)
        with browser_page(settings, save_session=False) as page:
            instagram = InstagramLoginPage(page, settings)
            instagram.open()
            instagram.navigation.first.wait_for(timeout=10_000)
            profile = own_profile_url(page) if instagram.authenticated() else None
            if not profile:
                return 1
            # The local receipt is written after Share confirmation and link lookup.
            confirmed_at = published_at.timestamp()
            link = resolve_post_url(
                page, profile, post["text"], confirmed_at - 120, timeout_ms=50_000,
                published_before=confirmed_at + 30, path_kind="reel" if post.get("video") else "p",
            )
    except (PlaywrightError, OSError, ValueError, KeyError, TypeError, AttributeError):
        return 1
    if not link:
        return 1
    print(link)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
