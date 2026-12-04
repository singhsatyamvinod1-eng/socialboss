"""Read visible post metrics from the dashboard's saved publication links."""

import argparse
import json
import re
from pathlib import Path
from urllib.parse import parse_qs, unquote, urljoin, urlparse

from playwright.sync_api import Error as BrowserError

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.engagement_cli import validate_url
from linkedin_automation.errors import WorkflowError


NUMBER = r"(?:[0-9]{1,3}(?:[,\u00a0\u202f ][0-9]{3})+|[0-9]+)"


def count(value):
    value = value.strip()
    return int(re.sub(r"\D", "", value)) if re.fullmatch(NUMBER, value) else None


def labeled(lines, labels, *, before=False):
    """Read a single explicit counter, never an abbreviated or ambiguous number."""
    labels = {label.casefold() for label in labels}
    values = []
    for index, line in enumerate(lines):
        if line.casefold() not in labels:
            continue
        neighbor = index + (-1 if before else 1)
        if 0 <= neighbor < len(lines):
            value = count(lines[neighbor])
            if value is not None:
                values.append(value)
    return values[0] if len(set(values)) == 1 else None


def text_lines(text):
    return [line.strip() for line in text.splitlines() if line.strip()]


def inline_counts(texts, terms):
    values = []
    for text in texts:
        for match in re.finditer(rf"(?:^|[,;]\s*)({NUMBER})\s+(?:{terms})(?=$|[,;.])", text, flags=re.I):
            values.append(count(match.group(1)))
    return values[0] if len(set(values)) == 1 else None


def linked_metrics(lines):
    # LinkedIn renders Discovery's values before labels; Engagement has label/value rows.
    end = lines.index("Top demographics") if "Top demographics" in lines else len(lines)
    discovery = lines[lines.index("Discovery") + 1:end] if "Discovery" in lines else []
    engagement = lines[lines.index("Engagement") + 1:end] if "Engagement" in lines else []
    likes = labeled(engagement, ["Likes"])
    if likes is None and labeled(engagement, ["Reactions"]) == 0:
        likes = 0  # Likes are a subset of LinkedIn reactions.
    return {"impressions": labeled(discovery, ["Impressions"], before=True),
            "membersReached": labeled(discovery, ["Members reached"], before=True),
            "comments": labeled(engagement, ["Comments"]), "likes": likes,
            "clicks": labeled(engagement, ["Link clicks", "Visits to links in this post", "Clicks on links in this post"])}


def wait_optional(locator, timeout=2600):
    try:
        locator.first.wait_for(state="visible", timeout=timeout)
    except BrowserError:
        return False
    return True


def safe_route(page, domain, pathname=None):
    current = urlparse(page.url)
    return (current.scheme == "https" and current.hostname in {domain, "www." + domain}
            and not current.username and not current.password and not current.port
            and (pathname is None or pathname(current.path)))


def linkedin(page, post):
    post_id = urlparse(post).path.rstrip('/').split(':')[-1]
    links = page.locator('a[href*="/analytics/post-summary/"]').filter(visible=True)
    if not wait_optional(links):
        return {}
    for anchor in links.all():
        url = urlparse(urljoin(page.url, anchor.get_attribute('href') or ''))
        if (url.scheme != 'https' or url.hostname not in {'linkedin.com', 'www.linkedin.com'}
                or url.username or url.password or url.port or not re.fullmatch(
                    rf'/analytics/post-summary/urn:li:(?:activity|share|ugcPost):{post_id}/?', unquote(url.path))):
            continue
        page.goto(url.geturl(), wait_until='domcontentloaded')
        if not safe_route(page, 'linkedin.com', lambda path: unquote(path) == unquote(url.path)):
            return {}
        if not wait_optional(page.get_by_text('Discovery', exact=True), 6500):
            return {}
        return linked_metrics(text_lines(page.locator('main').first.inner_text()))
    return {}


def instagram(page, post):
    controls = page.get_by_text('View insights', exact=True).filter(visible=True)
    if wait_optional(controls) and controls.count() == 1:
        control = controls.first
        # This is the author-only insights control, never a Like button.
        control.click(timeout=4000)
        headings = page.get_by_text(re.compile(r'^(Post|Reel|Media) insights$', re.I)).filter(visible=True)
        if wait_optional(headings, 8500) and safe_route(page, 'instagram.com', lambda path: path == urlparse(post).path
                                                                   or re.fullmatch(r'/insights/media/\d+/?', path)):
            # Prefer the smallest panel with a named reach counter. This excludes the feed behind a modal.
            lines = headings.first.evaluate('''e => {
              for (let p=e; p && p.tagName !== 'BODY'; p=p.parentElement) {
                const text = p.innerText || '';
                if (/^Accounts reached$/mi.test(text) && text.length < 7000) return text;
              }
              return '';
            }''')
            lines = text_lines(lines)
            return {"membersReached": labeled(lines, ["Accounts reached"]),
                    "impressions": labeled(lines, ["Impressions"]), "likes": labeled(lines, ["Likes"]),
                    "comments": labeled(lines, ["Comments"]), "clicks": labeled(lines, ["Link clicks"])}
    return {}


def x_metrics(page, post):
    status_id = urlparse(post).path.rstrip('/').split('/')[-1]
    target = page.locator('article[data-testid="tweet"]').filter(has=page.locator(f'a[href$="/status/{status_id}"] time')).filter(visible=True)
    if not wait_optional(target, 5000) or target.count() != 1:
        return {}
    groups = target.locator('[role="group"][aria-label]').filter(visible=True)
    labels = [item.get_attribute('aria-label') or '' for item in groups.all()]
    return {"impressions": inline_counts(labels, r'views?'), "likes": inline_counts(labels, r'likes?'),
            "comments": inline_counts(labels, r'replies|reply')}


def facebook(page, text):
    if not text:
        return {}
    dialogs = page.get_by_role('dialog').filter(has=page.get_by_text(text, exact=True)).filter(visible=True)
    if not wait_optional(dialogs, 6500) or dialogs.count() != 1:
        return {}
    dialog = dialogs.first
    controls = dialog.get_by_role('button', name=re.compile(r'^Comment on .+\'s post', re.I)).filter(visible=True)
    if not wait_optional(controls, 6500) or controls.count() != 1:
        return {}
    label = controls.first.get_attribute('aria-label') or ''
    comments = inline_counts([label.partition(', ')[2]], r'comments?')
    if comments is None and re.fullmatch(r"Comment on .+'s post", label, re.I):
        empty = dialog.get_by_text('No comments yet', exact=True).filter(visible=True)
        if empty.count() == 1:
            comments = 0
    return {"comments": comments}


def inspect(page, platform, post, text=None):
    validate_url(platform, post)
    url = urlparse(post)
    page.goto(post, wait_until='domcontentloaded')
    if not safe_route(page, url.hostname.removeprefix('www.'), lambda target: target.rstrip('/') == url.path.rstrip('/')):
        return {}
    if platform == 'facebook' and url.query and urlparse(page.url).query != url.query:
        expected, actual = parse_qs(url.query), parse_qs(urlparse(page.url).query)
        if any(actual.get(key) != expected.get(key) for key in ('story_fbid', 'id') if key in expected):
            return {}
    return facebook(page, text) if platform == 'facebook' else {'linkedin': linkedin, 'instagram': instagram, 'x': x_metrics}[platform](page, post)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--request', type=Path, required=True)
    parser.add_argument('--profile-dir', type=Path, required=True)
    args = parser.parse_args()
    job = json.loads(args.request.read_text(encoding='utf-8'))
    platform, output = job['platform'], Path(job['resultFile'])
    settings = Settings(args.profile_dir, platform=platform, channel='chrome', headless=True,
                        action_timeout_ms=5000, navigation_timeout_ms=18000)
    results = {}
    diagnostics = {"sign_in_required": 0, "not_exposed": 0, "browser_error": 0}
    with browser_page(settings, save_session=False) as page:
        for post in job['posts']:
            try:
                reading = inspect(page, platform, post['postUrl'], post.get('text'))
                results[post['key']] = reading
                if not any(value is not None for value in reading.values()):
                    current = urlparse(page.url)
                    reason = ("sign_in_required" if re.search(r"/(?:login|checkpoint|challenge|signin)(?:/|$)", current.path, re.I)
                              else "not_exposed")
                    diagnostics[reason] += 1
            except (BrowserError, WorkflowError, ValueError):
                diagnostics["browser_error"] += 1
                continue
    results["_diagnostics"] = diagnostics
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(results), encoding='utf-8')
    temporary.replace(output)


if __name__ == '__main__':
    main()
