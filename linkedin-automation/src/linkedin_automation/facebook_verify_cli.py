"""Reconcile a Facebook publication receipt with a post already on the profile."""

import argparse
import json
from datetime import datetime
from pathlib import Path

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.pages.facebook_publication import matching_profile_posts, own_profile_url
from linkedin_automation.post import ImagePost, PublicationRecord


def verify(profile_dir: Path, post: ImagePost, facebook_page_url: str | None = None) -> dict:
    receipt = PublicationRecord(profile_dir, post)
    inconclusive = {"status": "inconclusive"}
    if not receipt.path.exists():
        return inconclusive
    saved = json.loads(receipt.path.read_text(encoding="utf-8"))
    if saved.get("status") == "published" and saved.get("post_url"):
        return saved
    if saved.get("status") != "pending":
        return inconclusive
    try:
        attempted_at = datetime.fromisoformat(saved["attempted_at"])
    except (KeyError, ValueError, TypeError):
        return inconclusive
    if attempted_at.tzinfo is None:
        return inconclusive
    settings = Settings(profile_dir, platform="facebook", headless=True, channel="chrome")
    with browser_page(settings, save_session=False) as page:
        profile = facebook_page_url or own_profile_url(page)
        matches = None
        if profile and post.caption:
            for _ in range(2):
                matches = matching_profile_posts(
                    page, profile, post.caption, 16000, attempted_at=attempted_at,
                    video=bool(post.video),
                )
                if matches:
                    break
    if not matches or len(matches) != 1:
        return inconclusive
    if json.loads(receipt.path.read_text(encoding="utf-8")) != saved:
        return inconclusive
    link, posted_at = next(iter(matches.items()))
    receipt.complete(link, published_at=posted_at.isoformat())
    return json.loads(receipt.path.read_text(encoding="utf-8"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--post-file", type=Path, required=True)
    parser.add_argument("--profile-dir", type=Path, required=True)
    parser.add_argument("--result-file", type=Path, required=True)
    parser.add_argument("--facebook-page-url")
    args = parser.parse_args()
    result = verify(args.profile_dir, ImagePost.from_file(args.post_file), args.facebook_page_url)
    args.result_file.write_text(json.dumps(result), encoding="utf-8")


if __name__ == "__main__":
    main()
