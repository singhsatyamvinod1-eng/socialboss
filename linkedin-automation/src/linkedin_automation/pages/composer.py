"""The LinkedIn post composer and media upload."""

from pathlib import Path
import re
from urllib.parse import urljoin

from playwright.sync_api import Page, expect
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.errors import WorkflowError


class PostComposer:
    def __init__(self, page: Page) -> None:
        self.page = page
        self.dialog = (
            page.get_by_role("dialog")
            .filter(has=page.locator('[contenteditable="true"], textarea'))
            .filter(has=page.get_by_role("button", name="Post", exact=True))
            .filter(visible=True)
            .first
        )
        # Check an editable field inside a visible dialog, not an unrelated modal.
        self.editor = self.dialog.locator(
            '[contenteditable="true"]:visible, textarea:visible'
        ).first

    def wait_until_open(self, timeout_ms: int) -> None:
        try:
            self.editor.wait_for(state="visible", timeout=timeout_ms)
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "The LinkedIn composer editor did not appear after opening Start a post. "
                "Reconnect in Accounts and try again. No post was submitted."
            ) from exc

    def fill_caption(self, caption: str) -> None:
        self.editor.fill(caption)
        self.verify_caption(caption)

    def ensure_empty(self) -> None:
        existing = (
            self.editor.input_value()
            if self.editor.evaluate("el => el.tagName") == "TEXTAREA"
            else self.editor.inner_text()
        )
        if existing.strip() or self.dialog.get_by_role("button", name="Edit", exact=True).count():
            raise WorkflowError(
                "An existing draft is open. Save or discard it in LinkedIn "
                "before preparing this post."
            )

    def verify_caption(self, caption: str) -> None:
        try:
            if self.editor.evaluate("el => el.tagName") == "TEXTAREA":
                expect(self.editor).to_have_value(caption)
            else:
                expect(self.editor).to_have_text(caption, use_inner_text=True)
        except AssertionError as exc:
            raise WorkflowError("The composer did not retain the complete caption.") from exc

    def attach_image(self, image: Path, timeout_ms: int = 60_000) -> None:
        self.attach_images((image,), timeout_ms)

    def attach_images(self, images: tuple[Path, ...], timeout_ms: int = 60_000) -> None:
        self.attach_media(images, timeout_ms)

    def attach_video(self, video: Path, timeout_ms: int = 120_000) -> None:
        self.attach_media((video,), timeout_ms, video=True)

    def attach_media(self, files: tuple[Path, ...], timeout_ms: int, *, video: bool = False) -> None:
        with self.page.expect_file_chooser(timeout=timeout_ms) as chooser:
            self.dialog.get_by_role("button", name="Media", exact=True).or_(
                self.dialog.get_by_role("button", name="Add media", exact=True)
            ).filter(visible=True).first.click()
        chooser.value.set_files([str(file) for file in files], timeout=timeout_ms)
        media_dialog = (
            self.page.get_by_role("dialog")
            .filter(has=self.page.get_by_role("button", name="Next", exact=True))
            .filter(visible=True)
            .last
        )
        preview = (media_dialog.locator("video") if video else
                   media_dialog.get_by_role("img", name="Image Preview", exact=True).or_(
                       media_dialog.get_by_role("img", name=re.compile(r"^Preview of "))
                   ))
        preview.filter(visible=True).first.wait_for(timeout=timeout_ms)
        selected_images = media_dialog.get_by_role(
            "button", name=re.compile(r"^Select .+\.(?:png|jpe?g|webp)$", re.I)
        )
        if not video and selected_images.count() and selected_images.count() != len(files):
            raise WorkflowError("LinkedIn did not show every attached image. No post was submitted.")
        next_button = media_dialog.get_by_role("button", name="Next", exact=True)
        next_button.wait_for(state="visible", timeout=timeout_ms)
        expect(next_button).to_be_enabled(timeout=timeout_ms)
        next_button.click()
        self.wait_until_open(timeout_ms)
        # LinkedIn uploads after Next. An enabled Post button can appear before
        # upload completion, so verify the attachment itself before publishing.
        current_preview = self.dialog.get_by_role(
            "button", name="Edit media preview", exact=True
        ).filter(visible=True)
        current_preview.or_(self.dialog.get_by_role(
            "button", name="Edit", exact=True
        )).first.wait_for(state="visible", timeout=timeout_ms)
        if current_preview.count():
            self.dialog.get_by_role("button", name="Remove media", exact=True).wait_for(
                state="visible", timeout=timeout_ms
            )
        else:
            self.dialog.locator("video" if video else "img").first.wait_for(
                state="visible", timeout=timeout_ms
            )

    def publish(self, timeout_ms: int = 60_000) -> str:
        button = self.dialog.get_by_role("button", name="Post", exact=True)
        expect(button).to_be_enabled(timeout=timeout_ms)
        button.click()
        view_post = self.page.get_by_role("link", name="View post", exact=True)
        try:
            view_post.wait_for(state="visible", timeout=timeout_ms)
            url = view_post.get_attribute("href")
            if not url:
                raise WorkflowError("LinkedIn showed View post without a post URL.")
            return urljoin(self.page.url, url)
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Post was clicked, but publication could not be confirmed. "
                "Check LinkedIn before retrying to avoid a duplicate."
            ) from exc
