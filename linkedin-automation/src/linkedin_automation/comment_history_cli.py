"""Inspect or delete only comments recorded as sent by Socialboss."""

import argparse
import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError

from linkedin_automation.browser import browser_page
from linkedin_automation.config import Settings
from linkedin_automation.engagement_cli import EngagementPage
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram_comments import count_value, matches_body, own_username


# Instagram serves both the older "View replies (2)" control and the newer
# "View all 2 replies" control. Keep expansion scoped to the saved parent.
VIEW_REPLIES = re.compile(
    r"^View (?:replies(?:\s*\([\d,.kKmM]+\))?|all [\d,.kKmM]+ replies)$", re.I
)


class CommentInspector:
    def __init__(self, page, entry):
        self.page, self.entry = page, entry
        self.adapter = EngagementPage(page, entry["post"])
        self.adapter.max_comments = 500
        self.submitted = False

    def collapsed_thread(self, row):
        # Instagram currently places the thread control four wrappers above the
        # rendered comment row. Stop before crossing into neighboring comments.
        for level in range(1, 9):
            branch = row.locator(".." + "/.." * (level - 1))
            if branch.evaluate("e=>e.matches('main,[role=main],[role=dialog],body')"):
                break
            if branch.locator('[data-socialboss-comment]').count() > 1:
                break
            buttons = branch.get_by_role("button", name=VIEW_REPLIES)
            if buttons.count() == 1 and buttons.is_visible():
                return buttons
        return None

    def open(self):
        reference = self.entry.get("reference") or {}
        # Instagram's /c/ permalinks can filter out the parent reply thread on web.
        # Open the stored post, expand its thread, then match the immutable comment ID.
        self.adapter.open()
        self.username = own_username(self.page)
        if not self.username:
            raise WorkflowError("Could not verify the signed-in Instagram profile. Reconnect.")
        if reference.get("author") and reference["author"].lower() != self.username.lower():
            raise WorkflowError("This comment belongs to a different saved Instagram account.")

    def locate(self):
        reference = self.entry.get("reference") or {}
        identity = reference.get("platformCommentId")
        for _ in range(12):
            comments = self.adapter.scan()["comments"]
            matches = []
            for comment in comments:
                if comment["author"].lower() != self.username.lower():
                    continue
                if identity and comment.get("platformCommentId") != identity:
                    continue
                if not matches_body(comment["text"], self.entry["text"], self.entry.get("parent")):
                    continue
                if not identity:
                    if not re.fullmatch(r'\d+', str(comment.get("platformCommentId") or '')) or not comment.get("time"):
                        continue
                    try:
                        posted = datetime.fromisoformat(comment["time"].replace("Z", "+00:00"))
                        created = datetime.fromisoformat(self.entry["createdAt"].replace("Z", "+00:00"))
                        if posted.tzinfo is None or created.tzinfo is None:
                            continue
                    except (KeyError, ValueError, AttributeError):
                        continue
                    if not (
                        created - timedelta(minutes=5) <= posted <= created + timedelta(minutes=10)
                    ):
                        continue
                matches.append(comment)
            if len(matches) > 1:
                raise WorkflowError("Matching comments are ambiguous. Nothing was changed.")
            if matches:
                comment = matches[0]
                keys = self.adapter.rows[comment["id"]]
                if len(keys) != 1:
                    raise WorkflowError("Comment identity is ambiguous.")
                return comment, self.adapter.root.locator(
                    f'[data-socialboss-comment="{keys[0]}"]'
                )
            parent = self.entry.get("parent")
            parent_keys = self.adapter.rows.get((parent or {}).get("id"), [])
            expanded = False
            if len(parent_keys) == 1:
                parent_row = self.adapter.root.locator(
                    f'[data-socialboss-comment="{parent_keys[0]}"]'
                )
                buttons = self.collapsed_thread(parent_row)
                if buttons is not None:
                    buttons.click()
                    expanded = True
            if not expanded:
                self.adapter.root.evaluate("""root=>{
                  const e=[root,...root.querySelectorAll('*')].find(e=>
                    e.scrollHeight>e.clientHeight+80 && e.clientHeight>100 &&
                    /auto|scroll/.test(getComputedStyle(e).overflowY));
                  if(e)e.scrollTop+=500;else window.scrollBy(0,500);
                }""")
                more = self.adapter.root.get_by_role(
                    "button", name=re.compile(r"^(Load more comments|View more comments)$", re.I)
                )
                if not more.count():
                    more = self.adapter.root.get_by_role("button").filter(
                        has=self.page.locator('svg[aria-label="Load more comments"]')
                    )
                if more.count() == 1 and more.is_visible():
                    more.click()
            self.page.wait_for_timeout(500)
        raise WorkflowError("The saved comment was not located. It may be hidden or unavailable.")

    def verify_identity(self):
        self.open()
        comment, _ = self.locate()
        return {"status": "found", "reference": {**comment, "submittedText": comment["text"]},
                "message": "The selected comment and its owner were verified on Instagram."}

    def metrics(self, comment, row):
        # Keep counts scoped to this comment, never the original post's Like count.
        info = row.evaluate("""row=>{
          const controls=[...row.querySelectorAll('button,[role=button]')];
          const labels=controls.map(e=>(e.getAttribute('aria-label')||e.innerText).trim());
          const likes=labels.map(s=>s.match(/^([\\d,.]+[kKmM]?) likes?$/i))
            .find(Boolean)?.[1]||null;
          let branch=row,replyLabel=null;
          for(let i=0;i<4 && branch.parentElement;i++,branch=branch.parentElement){
            if(branch.matches('main,[role=main],[role=dialog]'))break;
            const buttons=[...branch.querySelectorAll('button,[role=button]')].filter(e=>
              /^(View|Hide) replies(?:\\s*\\([\\d,.kKmM]+\\))?$/i.test(e.innerText.trim()) ||
              /^View all [\\d,.kKmM]+ replies$|^Hide all replies$/i.test(e.innerText.trim()));
            if(buttons.length===1){replyLabel=buttons[0].innerText.trim();break;}
          }
          const keys=replyLabel?[...branch.querySelectorAll('[data-socialboss-comment]')]
            .filter(e=>e!==row && !e.contains(row))
            .map(e=>e.getAttribute('data-socialboss-comment')):[];
          return {likes,replyLabel,keys};
        }""")
        snapshot = self.adapter.scan()
        by_key = {
            keys[0]: identity for identity, keys in self.adapter.rows.items() if len(keys) == 1
        }
        ids = {by_key[key] for key in info["keys"] if key in by_key}
        replies = [item for item in snapshot["comments"] if item["id"] in ids]
        parent = self.entry.get("parent")
        if parent:
            # Instagram flattens replies beneath the original comment. Report only
            # loaded replies mentioning this account, rather than the parent's total.
            mention = re.compile(r"@" + re.escape(self.username) + r"(?![A-Za-z0-9_.])", re.I)
            replies = [item for item in replies if mention.search(item["text"])]
        count = None
        if not parent and info["replyLabel"]:
            match = re.search(
                r"\(([\d,.]+[kKmM]?)\)|^View all ([\d,.]+[kKmM]?) replies$",
                info["replyLabel"], re.I,
            )
            count = count_value(match[1] or match[2]) if match else None
        return {"status": "found", "observedAt": datetime.now(UTC).isoformat(),
                "reference": {**comment, "submittedText": comment["text"]},
                "likes": count_value(info["likes"]) if info["likes"] else None,
                "replyCount": count, "replies": replies, "partial": True,
                "note": "Loaded replies only. Replies to replies are shown when they mention you."}

    def check(self):
        self.open()
        comment, row = self.locate()
        # Expand one relevant thread to collect replies, without opening unrelated threads.
        buttons = self.collapsed_thread(row)
        if buttons is not None:
            buttons.click()
            self.page.wait_for_timeout(500)
            comment, row = self.locate()
        return self.metrics(comment, row)

    def delete(self, *, prepare_only=False):
        identity = (self.entry.get("reference") or {}).get("platformCommentId")
        if not identity:
            raise WorkflowError("Check comments first to verify the exact comment identity.")
        self.open()
        _, row = self.locate()
        row.hover()
        options = None
        for level in range(4):
            branch = row if level == 0 else row.locator(".." + "/.." * (level - 1))
            # A surrounding branch containing other comments is never a delete scope.
            ids = branch.locator('time').evaluate_all("""nodes=>nodes.map(e=>
              e.closest('a')?.getAttribute('href')?.match(/\\/c\\/(\\d+)/)?.[1]).filter(Boolean)""")
            if set(ids) != {str(identity)}:
                continue
            control = branch.get_by_role("button", name=re.compile(
                r"^(Comment Options|Comment options|More options|More)$", re.I
            ))
            if not control.count():
                control = branch.locator(
                    'svg[aria-label="Comment Options"],svg[aria-label="More options"]'
                )
            if control.count() == 1:
                options = control
                break
        if options is None:
            raise WorkflowError(
                "Could not uniquely identify this comment's options. Nothing deleted."
            )
        options.click()
        remove = self.page.get_by_role("button", name="Delete", exact=True).filter(visible=True)
        remove.first.wait_for(timeout=5000)
        if remove.count() != 1:
            raise WorkflowError("Instagram did not offer a unique Delete control for this comment.")
        if prepare_only:
            cancel = self.page.get_by_role("button", name="Cancel", exact=True).filter(visible=True)
            if cancel.count() == 1:
                cancel.click()
            else:
                self.page.keyboard.press("Escape")
            return {"status": "prepared", "message": "Delete control verified; nothing deleted."}
        self.submitted = True
        remove.click()
        row.wait_for(state="detached", timeout=5000)
        self.page.wait_for_timeout(500)
        editor = self.adapter.root.get_by_role("textbox", name=re.compile("Add a comment"))
        if not editor.is_visible() or any(
            item.get("platformCommentId") == identity for item in self.adapter.scan()["comments"]
        ):
            raise WorkflowError("Deletion was clicked but could not be confirmed. Check Instagram.")
        return {
            "status": "confirmed", "message": "Comment deleted from Instagram. History retained."
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--profile-dir", type=Path, required=True)
    args = parser.parse_args()
    job = json.loads(args.request.read_text(encoding="utf-8"))
    inspector = None
    try:
        if job["action"] not in {"check", "locate", "delete"} or not 1 <= len(job["entries"]) <= 10:
            raise WorkflowError("Invalid comment history job.")
        settings = Settings(args.profile_dir, platform="instagram", headless=True, channel="chrome")
        with browser_page(settings, save_session=False) as page:
            if job["action"] in {"locate", "delete"}:
                if len(job["entries"]) != 1:
                    raise WorkflowError("Choose one selected comment at a time.")
                inspector = CommentInspector(page, job["entries"][0])
                result = inspector.delete() if job["action"] == "delete" else inspector.verify_identity()
            else:
                observations = []
                for entry in job["entries"]:
                    try:
                        inspector = CommentInspector(page, entry)
                        observation = inspector.check()
                    except (WorkflowError, PlaywrightError) as error:
                        observation = {"status": "unavailable", "message": str(error)
                                       if isinstance(error, WorkflowError) else
                                       "Instagram did not expose the expected comment controls."}
                    observations.append({**observation, "id": entry["id"]})
                result = {"status": "confirmed", "observations": observations}
    except Exception as error:
        result = {"status": "needs_attention" if inspector and inspector.submitted
                  else "failed_before_submit", "message": str(error)
                  if isinstance(error, WorkflowError) else "The Instagram comment job failed."}
    output = Path(job["resultFile"])
    temporary = output.with_suffix(".tmp")
    temporary.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    temporary.replace(output)
    return 0 if result["status"] in {"confirmed", "found"} else 1


if __name__ == "__main__":
    raise SystemExit(main())
