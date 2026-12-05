"""Read a bounded Instagram feed from rendered pages; no external writes."""

import argparse
import base64
import json
import re
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qs, quote, urlparse

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.engagement_cli import EngagementPage
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram import InstagramLoginPage
from linkedin_automation.pages.instagram_hashtags import (
    matching_hashtags,
    normalize_hashtags,
    read_caption,
)
from linkedin_automation.pages.instagram_links import require_own_profile


def canonical_post(value):
    url = urlparse(value)
    if (url.scheme != "https" or url.hostname not in {"instagram.com", "www.instagram.com"}
            or url.username or url.password or url.port):
        return None
    match = re.fullmatch(r"/(?:[^/]+/)?(p|reel)/([A-Za-z0-9_-]+)/?", url.path)
    if not match:
        return None
    return f"https://www.instagram.com/{match[1]}/{match[2]}/"


def feed_links(page):
    return page.locator("main a[href]").evaluate_all(
        "nodes=>nodes.filter(a=>a.getClientRects().length).map(a=>a.href)"
    )


def collect_posts(page, maximum, stop_file, seen=None):
    posts = []
    seen = seen if seen is not None else set()
    idle = 0
    for _ in range(6):
        if stop_file.exists():
            break
        previous = len(posts)
        for href in feed_links(page):
            url = canonical_post(href)
            if url and url not in seen:
                seen.add(url)
                posts.append(url)
                if len(posts) == maximum:
                    return posts
        idle = idle + 1 if len(posts) == previous else 0
        if idle >= 2:
            break
        page.mouse.wheel(0, 850)
        page.wait_for_timeout(900)
    return posts


def hashtag_page_matches(value, tag):
    url = urlparse(value)
    path = f"/explore/tags/{quote(tag, safe='')}/"
    keyword = url.path == "/explore/search/keyword/" and (
        parse_qs(url.query).get("q") == ["#" + tag]
    )
    return url.scheme == "https" and url.hostname == "www.instagram.com" and not (
        url.username or url.password or url.port
    ) and (
        url.path == path or keyword
    )


def open_hashtag(page, tag):
    page.goto(
        f"https://www.instagram.com/explore/tags/{quote(tag, safe='')}/",
        wait_until="domcontentloaded",
    )
    page.get_by_role("main").wait_for()
    if not hashtag_page_matches(page.url, tag):
        raise WorkflowError("Instagram did not open the selected hashtag. Browsing stopped.")
    # Search results can load after the redirect; no fallback to home or Explore.
    page.locator('main a[href*="/p/"],main a[href*="/reel/"]').first.wait_for(timeout=10000)
    if not hashtag_page_matches(page.url, tag):
        raise WorkflowError("Instagram left the selected hashtag while loading. Browsing stopped.")


def capture_visual(adapter):
    """Capture the displayed post media, excluding avatars and related-post thumbnails."""
    media = adapter.root.locator("img,video")
    candidates = media.evaluate_all("""nodes=>nodes.map((e,index)=>{
      const box=e.getBoundingClientRect();
      const root=e.closest('main,[role=main],[role=dialog]');
      const editor=root?.querySelector('textarea');
      const beforeEditor=!editor ||
        !!(e.compareDocumentPosition(editor)&Node.DOCUMENT_POSITION_FOLLOWING);
      const loaded=e.tagName==='VIDEO'?e.readyState>=2:e.complete && e.naturalWidth>=180;
      return {index,kind:e.tagName==='VIDEO'?'video_frame':'photo',
        usable:loaded && beforeEditor && box.width>=180 && box.height>=180 &&
          box.right>0 && box.left<innerWidth && box.bottom>0 && box.top<innerHeight &&
          getComputedStyle(e).visibility!=='hidden' && e.getClientRects().length>0};
    }).filter(e=>e.usable)""")
    if not candidates:
        return {"images": [], "visualContext": {"kind": "none", "imageCount": 0}}
    candidate = candidates[0]
    element = media.nth(candidate["index"])
    try:
        if candidate["kind"] == "video_frame":
            element.evaluate("video=>video.pause()")
        image = element.screenshot(type="jpeg", quality=80, animations="disabled", timeout=5000)
    except PlaywrightError:
        return {"images": [], "visualContext": {"kind": "none", "imageCount": 0}}
    if len(image) > 4 * 1024 * 1024:
        return {"images": [], "visualContext": {"kind": "none", "imageCount": 0}}
    return {
        "images": [base64.b64encode(image).decode("ascii")],
        "visualContext": {"kind": candidate["kind"], "imageCount": 1},
    }


def visible_count(value):
    """Parse a displayed post count, leaving hidden or ambiguous values unknown."""
    if not isinstance(value, str):
        return None
    text = value.strip().replace("\u00a0", "")
    if re.fullmatch(r"\d{1,3}(?:,\d{3})+", text):
        return int(text.replace(",", ""))
    match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([KMB])?", text, re.I)
    if not match:
        return None
    if not match[2] and "." in match[1]:
        return None
    return round(float(match[1]) * {None: 1, "K": 1000, "M": 1000000, "B": 1000000000}[match[2].upper() if match[2] else None])


def read_post_engagement(root):
    """Read the post action row; never infer post likes from comment rows."""
    displayed = root.evaluate("""root => {
      for (const section of root.querySelectorAll('section')) {
        if (!section.getClientRects().length) continue;
        const nodes = [...section.querySelectorAll('svg[aria-label],span[role="button"]')];
        const labels = nodes.filter(node => node.tagName.toLowerCase() === 'svg')
          .map(node => node.getAttribute('aria-label')?.toLowerCase());
        if (!labels.some(label => label === 'like' || label === 'unlike') || !labels.includes('comment')) continue;
        const counts = {likes: null, comments: null};
        let next = null;
        for (const node of nodes) {
          if (node.tagName.toLowerCase() === 'svg') {
            const label = node.getAttribute('aria-label')?.toLowerCase();
            next = label === 'like' || label === 'unlike' ? 'likes' : label === 'comment' ? 'comments' : null;
          } else if (next && node.getClientRects().length && counts[next] === null) {
            counts[next] = node.textContent.trim();
            next = null;
          }
        }
        if (counts.likes !== null && counts.comments !== null) return counts;
      }
      return {likes: null, comments: null};
    }""")
    return {name: visible_count(displayed.get(name)) for name in ("likes", "comments")}


def read_post(page, url, allowed=None):
    post = {"platform": "instagram", "postUrl": url, "text": ""}
    adapter = EngagementPage(page, post)
    adapter.open()
    if canonical_post(page.url) != url:
        raise WorkflowError("Instagram did not open the selected post.")
    snapshot = adapter.scan()
    post["text"] = read_caption(adapter.root)
    post["engagement"] = read_post_engagement(adapter.root)
    # Preserve displayed order so the backend can select a top English comment.
    comments = [comment for comment in snapshot["comments"] if comment["actionable"]][:10]
    target = comments[0] if comments else None
    visual = capture_visual(adapter) if target and (allowed is None or matching_hashtags(post["text"], allowed)) else {
        "images": [], "visualContext": {"kind": "none", "imageCount": 0}
    }
    return {"post": post, "target": target, "comments": comments, **visual}


def scan_feed(
    page, settings, maximum, stop_file, hashtags, report=None, expected_account=None,
):
    hashtags = normalize_hashtags(hashtags)
    login = InstagramLoginPage(page, settings)
    login.open()
    login.wait_until_ready()
    if expected_account:
        require_own_profile(page, expected_account)
    started = monotonic()
    tag_limit = min(len(hashtags), max(4, min(8, maximum + 1)))
    candidate_limit = min(30, max(12, maximum * 4))
    per_tag = min(15, (candidate_limit + tag_limit - 1) // tag_limit)
    candidate_buckets = []
    seen = set()
    report = report if report is not None else {}
    report.update(searchedHashtags=[], searchNotes=[], scannedPosts=0, matchingPosts=0, commentPosts=0)
    for tag in hashtags[:tag_limit]:
        if stop_file.exists() or monotonic() - started >= 40:
            break
        report["searchedHashtags"].append(tag)
        try:
            open_hashtag(page, tag)
        except PlaywrightTimeout:
            if not hashtag_page_matches(page.url, tag):
                raise WorkflowError(
                    "Instagram left the selected hashtag. Browsing stopped."
                ) from None
            report["searchNotes"].append(f"#{tag}: no posts loaded; skipped.")
            continue
        if not hashtag_page_matches(page.url, tag):
            raise WorkflowError("Instagram left the selected hashtag while collecting posts. Browsing stopped.")
        found = collect_posts(page, per_tag, stop_file, seen)
        if not hashtag_page_matches(page.url, tag):
            raise WorkflowError("Instagram left the selected hashtag while collecting posts. Browsing stopped.")
        candidate_buckets.append((tag, found))
    # Sample each tag before deeper results. Keep a small buffer because the
    # model may reject comments by language, or a target may already have a reply.
    urls = [(posts[index], tag) for index in range(per_tag) for tag, posts in candidate_buckets if index < len(posts)]
    if not urls and not stop_file.exists():
        report["searchNotes"].append("Instagram returned no post links for the hashtags checked in this run.")
    items = []
    skipped_examples = 0
    for url, tag in urls[:candidate_limit]:
        if stop_file.exists() or report["commentPosts"] >= maximum + min(2, maximum):
            break
        if monotonic() - started >= 105:
            report["searchNotes"].append("Search time limit reached; results already checked are kept.")
            break
        report["scannedPosts"] += 1
        try:
            item = read_post(page, url, hashtags)
            item["sourceHashtag"] = tag
            item["matchedHashtags"] = matching_hashtags(item["post"]["text"], hashtags)
            if item["matchedHashtags"]:
                report["matchingPosts"] += 1
                if (item.get("target") or {}).get("actionable"):
                    report["commentPosts"] += 1
                else:
                    item["message"] = "The post matches, but no replyable comment was loaded."
                items.append(item)
            elif skipped_examples < 2:
                skipped_examples += 1
                item.update(target=None, comments=[], images=[], message=(
                    "Skipped: the post caption does not contain a selected hashtag." if item["post"]["text"]
                    else "Skipped: Instagram did not expose a readable caption to check its hashtag."
                ))
                items.append(item)
        except (WorkflowError, PlaywrightError):
            if login.needs_verification() or login.password.is_visible():
                raise WorkflowError(
                    "Instagram needs sign-in or verification. Reconnect in Accounts."
                ) from None
            if skipped_examples < 2:
                skipped_examples += 1
                items.append({
                    "post": {"platform": "instagram", "postUrl": url, "text": ""},
                    "target": None,
                    "sourceHashtag": tag,
                    "message": "Instagram did not load the caption or comments on this post; skipped.",
                })
    return items


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--profile-dir", type=Path, required=True)
    args = parser.parse_args()
    job = json.loads(args.request.read_text(encoding="utf-8"))
    try:
        maximum = job["maxPosts"]
        if type(maximum) is not int or not 1 <= maximum <= 10:
            raise WorkflowError("Choose between 1 and 10 feed posts.")
        hashtags = normalize_hashtags(job.get("hashtags"))
        settings = Settings(args.profile_dir, platform="instagram", headless=True, channel="chrome",
                            action_timeout_ms=9000, navigation_timeout_ms=12000)
        report = {}
        with browser_page(settings) as page:
            items = scan_feed(page, settings, maximum, Path(job["stopFile"]), hashtags, report,
                              expected_account=job.get("expectedAccount"))
        result = {"status": "confirmed", "items": items, **report}
    except Exception as error:
        certificate_error = isinstance(error, PlaywrightError) and "ERR_CERT_AUTHORITY_INVALID" in str(error)
        result = {
            "status": "failed_before_submit",
            "message": str(error) if isinstance(error, WorkflowError) else (
                "This server cannot verify Instagram's certificate. Ask your network administrator to provide the trusted network CA or exempt Instagram from HTTPS inspection."
                if certificate_error else
                "Instagram did not expose the expected feed or comments. "
                "Reconnect or open Instagram to check it."
            ),
        }
    output = Path(job["resultFile"])
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    temporary.replace(output)
    return 0 if result["status"] == "confirmed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
