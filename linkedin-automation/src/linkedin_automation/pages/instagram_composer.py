"""Prepare Instagram photo posts and Reels, then share once and verify."""

import logging
import re
import time

from playwright.sync_api import Page, expect
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.instagram_links import own_profile_url, post_url, resolve_post_url
from linkedin_automation.post import ImagePost


class InstagramComposer:
    def __init__(self, page: Page, timeout_ms: int = 60_000) -> None:
        self.page = page
        self.timeout = timeout_ms
        self.dialog = page.get_by_role("dialog").filter(visible=True).last
        self.editor = self.dialog.get_by_role("textbox", name="Add a caption...", exact=True)
        self.profile_url = None
        self.caption = None
        self.path_kind = "p"

    @staticmethod
    def validate(post: ImagePost) -> None:
        if not post.video and not 1 <= len(post.images) <= 10:
            raise WorkflowError("Instagram requires one MP4 video or 1 to 10 photos.")
        if any(image.suffix.lower() not in {".png", ".jpg", ".jpeg"} for image in post.images):
            raise WorkflowError("Use PNG or JPEG photos for Instagram publishing.")
        if len(post.caption.encode("utf-16-le")) // 2 > 2200:
            raise WorkflowError("Instagram captions must be within 2,200 characters.")

    def open(self) -> None:
        # Instagram may show notifications immediately after restoring a session.
        prompt = self.page.get_by_role("button", name=re.compile(r"^not now$", re.I))
        if prompt.count() == 1 and prompt.is_visible():
            prompt.click()
        self.profile_url = own_profile_url(self.page)
        new_post = self.page.get_by_role("link", name="New post", exact=True)
        if not new_post.count():
            # Instagram's compact sidebar now labels this SVG "Post".
            new_post = self.page.locator('a:has(svg[aria-label="Post"])')
        try:
            new_post.click(timeout=self.timeout)
            self.dialog.get_by_role("button", name="Select from computer", exact=True).wait_for(
                state="visible", timeout=self.timeout
            )
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Instagram's new-post dialog did not open. Reconnect and try again."
            ) from exc

    def prepare(self, post: ImagePost) -> None:
        self.validate(post)
        self.caption = post.caption
        self.path_kind = "reel" if post.video else "p"
        self.open()
        with self.page.expect_file_chooser(timeout=self.timeout) as chooser:
            self.dialog.get_by_role("button", name="Select from computer", exact=True).click()
        chooser.value.set_files([str(attachment) for attachment in post.attachments],
                                timeout=self.timeout)
        if post.video:
            notice = self.page.get_by_role("dialog").filter(
                has_text="Video posts are now shared as reels"
            ).filter(visible=True)
            crop = self.page.get_by_role("heading", name="Crop", exact=True).filter(visible=True)
            notice.or_(crop).first.wait_for(timeout=self.timeout)
            if notice.count():
                notice.get_by_role("button", name="OK", exact=True).click(timeout=self.timeout)
        self.dialog.get_by_role("heading", name="Crop", exact=True).wait_for(
            state="visible", timeout=self.timeout
        )
        # Keep the first image's original aspect ratio instead of silently choosing square.
        self.dialog.get_by_role("button", name="Select crop", exact=True).last.click()
        self.dialog.get_by_role("button", name=re.compile(r"^Original(?: |$)")).click()
        self.dialog.get_by_role("button", name="Next", exact=True).click()
        self.dialog.get_by_role("heading", name="Edit", exact=True).wait_for(
            state="visible", timeout=self.timeout
        )
        self.dialog.get_by_role("button", name="Next", exact=True).click()
        self.editor.wait_for(state="visible", timeout=self.timeout)
        self.editor.fill(post.caption)
        self.editor.press("Tab")
        try:
            expect(self.editor).to_have_text(
                post.caption, use_inner_text=True, timeout=self.timeout
            )
        except AssertionError as exc:
            raise WorkflowError("Instagram did not retain the complete caption.") from exc
        preview = (self.dialog.locator("video") if post.video else
                   self.dialog.get_by_role("img", name="Photo for tag placement", exact=True))
        preview.filter(visible=True).first.wait_for(timeout=self.timeout)
        expect(self.dialog.get_by_role("button", name="Share", exact=True)).to_be_enabled(
            timeout=self.timeout
        )

    def publish(self) -> str | None:
        # The caller reserves a receipt before this single irreversible click.
        submitted_at = time.time()
        self.dialog.get_by_role("button", name="Share", exact=True).click(timeout=self.timeout)
        try:
            self.page.get_by_text(re.compile(r"^Your (?:post|reel) has been shared\.$", re.I)).wait_for(
                state="visible", timeout=self.timeout
            )
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Share was clicked, but Instagram did not confirm publication. "
                "Check Instagram before retrying to avoid a duplicate."
            ) from exc
        # Success is authoritative even when Instagram does not expose a permalink here.
        for link in self.dialog.locator("a[href]").all():
            url = post_url(link.get_attribute("href") or "", self.page.url)
            if url:
                return url
        if self.profile_url and self.caption is not None:
            url = resolve_post_url(self.page, self.profile_url, self.caption, submitted_at,
                                   path_kind=self.path_kind)
            if url:
                return url
        logging.getLogger(__name__).warning(
            "Instagram confirmed publication, but its post link could not be verified. "
            "The successful receipt is kept; this post will not be submitted again."
        )
        return None
