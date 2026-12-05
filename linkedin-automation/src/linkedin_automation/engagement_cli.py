"""One dashboard engagement job. Never retries an external write."""

import argparse
import hashlib
import json
import re
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram import InstagramLoginPage
from linkedin_automation.pages.instagram_comments import sent_reference
from linkedin_automation.pages.instagram_hashtags import require_hashtag_scope
from linkedin_automation.pages.instagram_links import require_own_profile


def validate_url(platform, value):
    url = urlparse(value)
    domains = {
        "facebook": "facebook.com",
        "instagram": "instagram.com",
        "linkedin": "linkedin.com",
        "x": "x.com",
    }
    if (
        platform not in domains
        or url.scheme != "https"
        or url.username
        or url.password
        or url.hostname not in {domains[platform], "www." + domains[platform]}
    ):
        raise WorkflowError("The saved post URL does not belong to this platform.")
    patterns = {
        "facebook": r"/(?:[^/]+/posts/[^/]+/?|reel/[0-9]+/?|permalink.php|story.php)",
        "instagram": r"/(?:[^/]+/)?(?:p|reel)/[^/]+/?",
        "x": r"/[^/]+/status/\d+",
        "linkedin": r"/feed/update/urn:li:activity:\d+/?",
    }
    if not re.fullmatch(patterns[platform], url.path):
        raise WorkflowError("A direct published post URL is required.")


# Inspect rendered comment rows only. No private application state or network APIs.
COMMENT_ROWS = r"""(root, {platform,limit}) => {
  root.querySelectorAll('[data-socialboss-comment]').forEach(e=>e.removeAttribute('data-socialboss-comment'));
  let candidates=[];
  if(platform==='x') {
    candidates=[...root.querySelectorAll('article[data-testid="tweet"]')].slice(1);
  } else {
    const replies=[...root.querySelectorAll('button,[role=button]')].filter(e=>
      /^(reply|reply to .+)$/i.test((e.getAttribute('aria-label')||e.innerText).trim()));
    for(const reply of replies) {
      let row=reply.parentElement;
      for(let i=0; i<9 && row && row!==root; i++,row=row.parentElement) {
        const authors=[...row.querySelectorAll('a[href]')].filter(a=>a.innerText.trim());
        if(authors.length && row.innerText.trim().length >
          reply.innerText.trim().length+authors[0].innerText.trim().length+2) {
          candidates.push(row);break;
        }
      }
    }
  }
  const seen=new Set(); const results=[];
  for(const row of candidates) {
    if(seen.has(row)||!row.getClientRects().length)continue;seen.add(row);
    const authorNode=platform==='x'?row.querySelector('[data-testid="User-Name"]'):
      [...row.querySelectorAll('a[href]')].find(a=>a.innerText.trim());
    const author=(authorNode?.innerText||'').trim();
    const content=row.querySelector('[data-testid="tweetText"],'+
      '.comments-comment-item__main-content,.comments-comment-item-content-body');
    const clean=row.cloneNode(true);
    clean.querySelectorAll('button,[role=button],time').forEach(e=>e.remove());
    const authorCopy=[...clean.querySelectorAll('a[href]')].find(a=>a.textContent.trim()===author);
    if(authorCopy)authorCopy.remove();
    const instagramText=platform==='instagram'?[...row.querySelectorAll('span[dir="auto"]')]
      .find(e=>e.innerText.trim() && e.innerText.trim()!==author && !authorNode?.contains(e)
        && !e.contains(authorNode) && !e.querySelector('time')
        && !e.closest('button,[role=button],time')):null;
    const text=(content?.innerText||instagramText?.innerText||clean.textContent).trim();
    if(!author||!text)continue;
    const key=String(results.length);row.setAttribute('data-socialboss-comment',key);
    results.push({key,author,text,time:row.querySelector('time')?.getAttribute('datetime')||null,
      authorUrl:authorNode?.getAttribute('href')||null,
      platformCommentId:row.querySelector('time')?.closest('a')?.getAttribute('href')
        ?.match(/\/c\/(\d+)/)?.[1]||null});
    if(results.length===limit)break;
  }
  return results;
}"""


class EngagementPage:
    def __init__(self, page, post):
        self.page, self.post = page, post
        self.platform = post["platform"]
        self.submitted = False
        self.root = None
        self.rows = {}
        self.sent_comment = None
        self.max_comments = 100

    def open(self, comment_id=None):
        validate_url(self.platform, self.post["postUrl"])
        url = self.post["postUrl"]
        if comment_id is not None:
            if self.platform != "instagram" or not re.fullmatch(r"\d+", str(comment_id)):
                raise WorkflowError("Invalid Instagram comment identity.")
            url = url.rstrip("/") + "/c/" + str(comment_id) + "/"
        self.page.goto(url, wait_until="domcontentloaded")
        if self.platform == "facebook":
            self.root = (
                self.page.get_by_role("dialog")
                .filter(has=self.page.get_by_text(self.post["text"], exact=True))
                .filter(visible=True)
                .last
            )
            self.root.get_by_role("textbox", name=re.compile("Write a comment")).wait_for()
        elif self.platform == "linkedin":
            self.root = self.page.get_by_role("region", name="Primary content")
            self.root.get_by_role("textbox", name="Text editor for creating comment").wait_for()
        elif self.platform == "instagram":
            dialog = self.page.get_by_role("dialog").filter(
                has=self.page.get_by_role("textbox", name=re.compile("Add a comment"))
            ).filter(visible=True)
            self.root = dialog if dialog.count() == 1 else self.page.get_by_role("main")
            self.root.get_by_role("textbox", name=re.compile("Add a comment")).wait_for()
        else:
            self.root = self.page.get_by_role("region", name="Conversation")
            self.root.locator('article[data-testid="tweet"]').first.wait_for()
        self.page.wait_for_timeout(1000)

    def scan(self):
        comments = []
        self.rows = {}
        for row in self.root.evaluate(COMMENT_ROWS, {
            "platform": self.platform, "limit": self.max_comments
        }):
            identity = hashlib.sha256((row["author"] + "\0" + row["text"]).encode()).hexdigest()
            self.rows.setdefault(identity, []).append(row["key"])
            comments.append(
                {"id": identity, "author": row["author"], "text": row["text"], "time": row["time"],
                 "authorUrl": row.get("authorUrl"),
                 "platformCommentId": row.get("platformCommentId"),
                 "commentUrl": (self.post.get("postUrl", "").rstrip("/") + "/c/"
                                + row["platformCommentId"] + "/")
                 if row.get("platformCommentId") else None}
            )
        for comment in comments:
            comment["actionable"] = len(self.rows[comment["id"]]) == 1
        button, liked = self.like_control(self.post_root())
        return {
            "comments": comments,
            "syncedAt": datetime.now(UTC).isoformat(),
            "liked": liked,
            "canLike": button.count() == 1 or liked,
            "partial": True,
            "note": "Loaded comments only; hidden, filtered and older replies may not be included.",
        }

    def post_root(self):
        if self.platform == "x":
            return self.root.locator('article[data-testid="tweet"]').first
        if self.platform == "linkedin":
            return (
                self.root.get_by_role("listitem")
                .filter(has=self.page.get_by_role("heading", name="Feed post"))
                .first
            )
        return self.root

    def target_root(self, target):
        if not target:
            return self.post_root()
        keys = self.load_target(target)
        if len(keys) != 1:
            raise WorkflowError(
                "The comment changed or is ambiguous. Sync again before responding."
            )
        return self.root.locator(f'[data-socialboss-comment="{keys[0]}"]')

    def load_target(self, target):
        for _ in range(6):
            snapshot = self.scan()
            keys = self.rows.get(target["id"], [])
            if keys:
                if target.get("platformCommentId") and not any(
                    comment["id"] == target["id"] and comment["platformCommentId"] == target["platformCommentId"]
                    for comment in snapshot["comments"]
                ):
                    return []
                return keys
            if self.platform != "instagram":
                break
            self.root.evaluate("""root=>{
              const scroller=[root,...root.querySelectorAll('*')].find(e=>
                e.scrollHeight>e.clientHeight+80 && e.clientHeight>100 &&
                /auto|scroll/.test(getComputedStyle(e).overflowY));
              if(scroller)scroller.scrollTop+=500;
              else window.scrollBy(0,500);
            }""")
            self.page.wait_for_timeout(500)
        return []

    def like_control(self, root):
        if self.platform == "x":
            return root.locator('[data-testid="like"]'), root.locator(
                '[data-testid="unlike"]'
            ).count() == 1
        if self.platform == "linkedin":
            button = root.get_by_role("button", name=re.compile(r"^Reaction button state:"))
            if button.count() == 1:
                return button, "no reaction" not in (button.get_attribute("aria-label") or "")
        liked = root.get_by_role("button", name=re.compile(r"^(Unlike|Remove like)$", re.I))
        button = root.get_by_role("button", name="Like", exact=True)
        # Post-level controls precede the comment list; never act on a comment by accident.
        if root == self.root:
            outside_comments = root.locator(":not([data-socialboss-comment] *)")
            button = button.and_(outside_comments).first
            liked = liked.and_(outside_comments).first
        pressed = button.count() == 1 and button.get_attribute("aria-pressed") == "true"
        return button, liked.count() == 1 or pressed

    def like(self, target):
        root = self.target_root(target)
        button, liked = self.like_control(root)
        if liked:
            return
        if button.count() != 1:
            raise WorkflowError(
                "Could not uniquely identify the Like control. Nothing was clicked."
            )
        self.submitted = True
        button.click()
        for _ in range(20):
            _, liked = self.like_control(root)
            if liked:
                return
            self.page.wait_for_timeout(250)
        raise WorkflowError(
            "Like was clicked but its new state could not be confirmed. Sync before retrying."
        )

    def comment(self, text, target, *, prepare_only=False):
        root = self.target_root(target)
        if target:
            reply = root.get_by_role("button", name=re.compile(r"^Reply(?: to .+)?$", re.I))
            if self.platform == "x":
                reply = root.locator('[data-testid="reply"]')
            if reply.count() != 1:
                raise WorkflowError("Could not uniquely identify Reply. Nothing was submitted.")
            reply.click()
        if self.platform == "x":
            area = self.page.get_by_role("dialog") if target else self.root
            editor = area.get_by_role("textbox", name="Post text", exact=True)
            send = area.get_by_role("button", name="Reply", exact=True)
        elif self.platform == "instagram":
            area = self.root
            editor = area.get_by_role("textbox", name=re.compile("Add a comment"))
            send = area.get_by_role("button", name="Post", exact=True)
        elif self.platform == "facebook":
            area = root if target else self.root
            editor = area.get_by_role(
                "textbox", name=re.compile("Write a (?:comment|reply)|Reply to")
            )
            send = None
        else:
            area = root if target else self.root
            editor = area.get_by_role(
                "textbox", name=re.compile("Text editor for creating (?:comment|reply)")
            )
            send = area.get_by_role("button", name=re.compile(r"^(Post comment|Comment|Reply)$"))
        if editor.count() != 1:
            raise WorkflowError(
                "The comment editor could not be identified safely. Sync and retry."
            )
        existing = (
            editor.input_value()
            if editor.evaluate("e=>e.tagName") == "TEXTAREA"
            else editor.inner_text()
        )
        if existing.strip() and not (
            target and self.platform == "instagram" and existing.strip().startswith("@")
        ):
            raise WorkflowError(
                "An existing comment draft is open. Clear it on the platform first."
            )
        prefix = existing.strip() + " " if target and self.platform == "instagram" else ""
        if target and self.platform == "instagram":
            username = urlparse(target.get("authorUrl") or "").path.strip("/")
            if not re.fullmatch(r"[A-Za-z0-9_.]+", username) or existing.strip().casefold() != (
                "@" + username.casefold()
            ):
                raise WorkflowError(
                    "Instagram did not confirm the selected reply recipient. Nothing was submitted."
                )
        submitted_text = prefix + text
        editor.fill(submitted_text)
        if send is not None:
            # LinkedIn can expose both its toolbar Comment button and submit button.
            send = send.filter(visible=True).last
            expect(send).to_be_enabled()
        if prepare_only:
            editor.fill("")
            return
        previous_count = sum(
            not match.evaluate('e=>!!e.closest("[contenteditable=true],textarea")')
            for match in self.root.get_by_text(submitted_text, exact=True)
            .filter(visible=True).all()
        )
        self.submitted = True
        if send is None:
            editor.press("Enter")
        else:
            send.click()
        # Confirmation requires the submitted text to appear outside the editor.
        for _ in range(30):
            matches = self.root.get_by_text(submitted_text, exact=True).filter(visible=True)
            if matches.count() <= previous_count:
                self.page.wait_for_timeout(300)
                continue
            for match in matches.all():
                if not match.evaluate('e=>!!e.closest("[contenteditable=true],textarea")'):
                    if self.platform == "instagram":
                        self.sent_comment = sent_reference(self, submitted_text, target)
                    return
            self.page.wait_for_timeout(300)
        raise WorkflowError(
            "Comment submitted but not confirmed. Check the platform before trying again."
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--profile-dir", type=Path, required=True)
    args = parser.parse_args()
    job = json.loads(args.request.read_text(encoding="utf-8"))
    adapter = None
    result = None
    try:
        settings = Settings(
            args.profile_dir, platform=job["post"]["platform"], headless=True, channel="chrome"
        )
        with browser_page(settings) as page:
            if settings.platform == "instagram" and job.get("expectedAccount"):
                login = InstagramLoginPage(page, settings)
                login.open()
                login.wait_until_ready()
                require_own_profile(page, job["expectedAccount"])
            adapter = EngagementPage(page, job["post"])
            adapter.open()
            before = adapter.scan()
            if "allowedHashtags" in job:
                require_hashtag_scope(adapter, job["allowedHashtags"])
            if job["action"] == "like":
                adapter.like(job.get("target"))
            elif job["action"] in {"comment", "reply"}:
                adapter.comment(job["text"], job.get("target"))
            result = {
                "status": "confirmed",
                "message": "Synced." if job["action"] == "sync" else "Action confirmed.",
                "snapshot": before if job["action"] == "sync" else adapter.scan(),
                "sentComment": adapter.sent_comment,
            }
    except Exception as error:
        message = (
            str(error)
            if isinstance(error, WorkflowError)
            else (
                "The platform page did not expose the expected controls. "
                "Reconnect or open the post to check it."
            )
        )
        result = {
            "status": "needs_attention"
            if adapter and adapter.submitted
            else "failed_before_submit",
            "message": message,
        }
    output = Path(job["resultFile"])
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    temporary.replace(output)
    return 0 if result["status"] == "confirmed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
