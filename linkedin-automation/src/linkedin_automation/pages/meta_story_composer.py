"""Share one image or video to an IDSSPL Meta Story through Business Suite."""

import re

from playwright.sync_api import Page, expect
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.errors import WorkflowError
from linkedin_automation.post import ImagePost

FACEBOOK_PAGE_NAME = "Idsspl Technologies Pvt. Ltd."
INSTAGRAM_ACCOUNT_NAME = "idsspl_official"


class MetaStoryComposer:
    def __init__(self, page: Page, timeout_ms: int = 60_000) -> None:
        self.page = page
        self.timeout = timeout_ms

    @staticmethod
    def validate(post: ImagePost) -> None:
        if post.placement != "story" or post.platform not in {"facebook", "instagram"}:
            raise WorkflowError("Choose a Facebook or Instagram story.")
        if len(post.attachments) != 1:
            raise WorkflowError("A Meta story needs exactly one image or MP4 video.")
        if post.image and post.image.suffix.lower() not in {".png", ".jpg", ".jpeg"}:
            raise WorkflowError("Use a PNG or JPEG image for a Meta story.")

    def open(self, target: str) -> None:
        self.page.goto("https://business.facebook.com/latest/posts/", wait_until="domcontentloaded")
        try:
            create = self.page.get_by_role("button", name="Create post", exact=True)
            create.last.wait_for(state="visible", timeout=self.timeout)
            # The second button is the split-button menu, not the post composer.
            create.last.click(timeout=self.timeout)
            self.page.get_by_role("menuitem", name="Create story", exact=True).click(
                timeout=self.timeout
            )
            self.page.get_by_role("heading", name="Create story", exact=True).wait_for(
                state="visible", timeout=self.timeout
            )
            selector = self.page.get_by_role("combobox")
            selector.click(timeout=self.timeout)
            options = {
                "facebook": self.page.get_by_role("option", name=FACEBOOK_PAGE_NAME, exact=True),
                "instagram": self.page.get_by_role(
                    "option", name=INSTAGRAM_ACCOUNT_NAME, exact=True
                ),
            }
            for option in options.values():
                option.wait_for(state="visible", timeout=self.timeout)
            for platform, option in options.items():
                selected = option.get_attribute("aria-selected") == "true"
                if selected != (platform == target):
                    option.click(timeout=self.timeout)
            # Verify the exact destination before any media is sent or Share is clicked.
            if selector.get_attribute("aria-expanded") != "true":
                selector.click(timeout=self.timeout)
            if any(
                option.get_attribute("aria-selected") != ("true" if platform == target else "false")
                for platform, option in options.items()
            ):
                raise WorkflowError("Meta did not keep the requested Story destination.")
            selector.press("Escape")
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Meta Business Suite did not open the Story composer for IDSSPL. "
                "Reconnect Facebook and confirm the Instagram account is linked to the Page."
            ) from exc

    def prepare(self, post: ImagePost) -> None:
        self.validate(post)
        self.open(post.platform)
        try:
            with self.page.expect_file_chooser(timeout=self.timeout) as chooser:
                self.page.get_by_role("button", name="Add photo/video", exact=True).click(
                    timeout=self.timeout
                )
            chooser.value.set_files(str(post.attachments[0]), timeout=self.timeout)
            expect(self.page.get_by_role("button", name="Share", exact=True)).to_be_enabled(
                timeout=self.timeout
            )
            self.page.get_by_text("Upload media to preview your story.", exact=True).wait_for(
                state="hidden", timeout=self.timeout
            )
        except (PlaywrightTimeoutError, AssertionError) as exc:
            raise WorkflowError(
                "Meta did not accept or finish preparing the Story media. Nothing was shared."
            ) from exc

    def publish(self) -> None:
        # The caller writes a pending receipt before this single irreversible click.
        self.page.get_by_role("button", name="Share", exact=True).click(timeout=self.timeout)
        confirmation = self.page.get_by_text(
            re.compile(
                r"(?:your )?stor(?:y|ies) "
                r"(?:has |have |was |were |is )?(?:been )?shared|story published",
                re.I,
            )
        ).filter(visible=True)
        try:
            confirmation.first.wait_for(state="visible", timeout=self.timeout)
        except PlaywrightTimeoutError as exc:
            raise WorkflowError(
                "Share was clicked, but Meta did not confirm the Story. "
                "Check Facebook or Instagram "
                "before retrying to avoid a duplicate."
            ) from exc
        return None
