"""Read and verify Facebook posts on the connected profile or managed Page."""

import re
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlencode, urljoin, urlparse

from playwright.sync_api import Error as BrowserError, expect


FACEBOOK_URL = "https://www.facebook.com/"
MESSAGE = '[data-ad-preview="message"], [data-ad-comet-preview="message"]'
TIMESTAMP = 'a[href*="__tn__=%2CO"]'
CAPTION_TEXT = """element => {
    function read(node) {
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        if (node.matches('img')) return node.alt;
        if (node.matches('br')) return '\\n';
        if (node.matches('[hidden], script, style') ||
            (node.matches('button, [role="button"]') && /^See (more|less)$/i.test(node.innerText.trim()))) return '';
        const text = Array.from(node.childNodes, read).join('');
        return node.matches('div, p') ? '\\n' + text + '\\n' : text;
    }
    return read(element);
}"""


def facebook_post_url(value: str) -> str | None:
    parsed = urlparse(urljoin(FACEBOOK_URL, value))
    if (parsed.scheme != "https" or parsed.hostname not in {"facebook.com", "www.facebook.com"}
            or parsed.username or parsed.password):
        return None
    if re.fullmatch(r"/(?:[^/]+/posts/[A-Za-z0-9]+|reel/[0-9]+)/?", parsed.path):
        return f"https://www.facebook.com{parsed.path}"
    query = parse_qs(parsed.query)
    if parsed.path in {"/permalink.php", "/story.php"} and query.get("story_fbid") and query.get("id"):
        params = urlencode({"story_fbid": query["story_fbid"][0], "id": query["id"][0]})
        return f"https://www.facebook.com{parsed.path}?{params}"
    return None


def own_profile_url(page) -> str | None:
    for cookie in page.context.cookies(FACEBOOK_URL):
        if cookie["name"] == "c_user" and re.fullmatch(r"[0-9]+", cookie["value"]):
            return f"{FACEBOOK_URL}profile.php?id={cookie['value']}"
    return None


def normalized_caption(value: str) -> str:
    return " ".join(value.replace("\ufe0f", "").split())


def visible_post_time(lookup) -> datetime | None:
    tooltip = lookup.get_by_role("tooltip").filter(
        visible=True, has_text=re.compile(r"\b\d{4} at \d{1,2}:\d{2}\b")
    )
    tooltip.first.wait_for(timeout=2500)
    values = tooltip.all_inner_texts()
    if len(values) != 1:
        return None
    value = " ".join(values[0].replace(",", " ").split())
    for date in ("%A %d %B %Y", "%A %B %d %Y"):
        for clock in ("%H:%M", "%I:%M %p"):
            try:
                # Facebook displays this tooltip in the browser's local time.
                return datetime.strptime(value, f"{date} at {clock}").astimezone(UTC)
            except ValueError:
                continue
    return None


def matching_profile_posts(page, profile_url, caption, timeout, *, attempted_at=None, video=False):
    """Find recent posts with the exact rendered caption and the connected author."""
    expected = normalized_caption(caption)
    if not profile_url or not expected:
        return None
    target = urlparse(profile_url)
    if target.scheme != "https" or target.hostname not in {"facebook.com", "www.facebook.com"}:
        return None
    if target.path == "/profile.php":
        owner = parse_qs(target.query).get("id", [None])[0]
        if not owner or not re.fullmatch(r"[0-9]+", owner):
            return None
        owner_link = f'profile.php?id={owner}&'
    else:
        slug = target.path.strip("/")
        if not re.fullmatch(r"[A-Za-z0-9._-]+", slug):
            return None
        owner_link = f'/{slug}'
    lookup = page.context.new_page()
    try:
        lookup.goto(profile_url, wait_until="domcontentloaded", timeout=timeout)
        current = urlparse(lookup.url)
        if (current.scheme != "https" or current.hostname not in {"facebook.com", "www.facebook.com"}
                or current.path.startswith(("/login", "/checkpoint"))):
            return None
        main = lookup.get_by_role("main").first
        messages = main.locator(MESSAGE).filter(visible=True)
        try:
            messages.first.wait_for(timeout=min(timeout, 7000))
        except BrowserError:
            ready = main.get_by_text("Edit profile", exact=True).filter(visible=True)
            if target.path != "/profile.php":
                ready = main.get_by_text("Manage", exact=True).filter(visible=True)
            return {} if ready.count() else None
        matches = {}
        for message in messages.all()[:20]:
            caption_text = normalized_caption(message.evaluate(CAPTION_TEXT))
            excerpt = caption_text.removesuffix(" See more").rstrip(" .…")
            if caption_text != expected and excerpt and expected.startswith(excerpt):
                more = message.get_by_text("See more", exact=True).filter(visible=True)
                if more.count() == 1:
                    more.click(timeout=2000)
                    caption_text = normalized_caption(message.evaluate(CAPTION_TEXT))
            if caption_text != expected:
                continue
            container = message.locator(
                f'xpath=ancestor::div[.//a[contains(@href,"__tn__=%2CO")] and '
                f'.//a[contains(concat(@href,"&"),"{owner_link}")]][1]'
            )
            if not container.count() or container.locator(MESSAGE).count() != 1:
                continue
            stamp = container.locator(TIMESTAMP).filter(visible=True).first
            if not stamp.count():
                continue
            stamp.hover(timeout=4000)
            try:
                expect(stamp).to_have_attribute(
                    "href", re.compile(r"story_fbid=|/posts/|/reel/"), timeout=3500
                )
            except AssertionError:
                continue
            link = facebook_post_url(stamp.get_attribute("href") or "")
            if not link or (video and "/reel/" not in link and not container.locator("video").count()):
                continue
            posted_at = None
            if attempted_at is not None:
                posted_at = visible_post_time(lookup)
                earliest = attempted_at.replace(second=0, microsecond=0)
                latest = attempted_at + timedelta(minutes=15)
                if posted_at is None:
                    return None
                if not earliest <= posted_at <= latest:
                    continue
            matches[link] = posted_at
        return matches
    except BrowserError:
        return None
    finally:
        lookup.close()
