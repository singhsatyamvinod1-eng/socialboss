"""Facebook profile posts with one submission and verified permalink capture."""

import re
import time
from urllib.parse import urljoin

from playwright.sync_api import Page, expect
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.facebook import COMPOSER_PROMPT
from linkedin_automation.pages.facebook_publication import (
    facebook_post_url,
    matching_profile_posts,
    own_profile_url,
)
from linkedin_automation.post import ImagePost


class FacebookComposer:
    def __init__(self, page: Page, timeout_ms: int = 60_000, audience: str | None = None,
                 target_page_url: str | None = None) -> None:
        self.page = page
        self.timeout = timeout_ms
        self.audience = audience
        self.target_page_url = target_page_url
        self.caption = None
        self.previous_links = None
        self.profile_url = None
        self.video = False
        self.dialog = (
            page.get_by_role("dialog")
            .filter(has=page.locator('[contenteditable="true"][role="textbox"]'))
            .filter(visible=True)
            .last
        )
        self.editor = self.dialog.locator('[contenteditable="true"][role="textbox"]').filter(visible=True).first
        self.submit_button = page.get_by_role("button", name="Post", exact=True).filter(visible=True).last

    @staticmethod
    def validate(post: ImagePost) -> None:
        if len(post.images) > 10 or any(
            image.suffix.lower() not in {".png", ".jpg", ".jpeg"} for image in post.images
        ):
            raise WorkflowError("Use up to ten PNG or JPEG photos for Facebook.")
        if len(post.caption.encode("utf-16-le")) // 2 > 3000:
            raise WorkflowError("Keep Facebook captions within this tool's 3,000-character limit.")

    def wait_for_composer(self) -> None:
        deadline = time.monotonic() + self.timeout / 1000
        continued = False
        saved = False
        while time.monotonic() < deadline:
            if self.editor.is_visible():
                return
            modal = self.page.get_by_role("dialog").filter(visible=True).last
            if modal.count():
                text = modal.inner_text()
                if "Review audience" in text and not continued:
                    modal.get_by_role("button", name="Continue", exact=True).click()
                    continued = True
                elif "Who can see your future posts and reels?" in text and not saved:
                    if self.audience not in {"Public", "Friends", "Only me"}:
                        raise WorkflowError("Facebook requires an audience choice before posting.")
                    modal.get_by_text(self.audience, exact=True).click()
                    modal.get_by_role(
                        "button",
                        name=re.compile(
                            r"^Save(?: privacy audience selection and close dialogue)?$"
                        ),
                    ).click()
                    saved = True
            self.page.wait_for_timeout(250)
        if continued:
            raise WorkflowError(
                "Facebook's Update settings panel is stuck loading after Review audience. "
                "The post editor never became available. No post was submitted."
            )
        raise WorkflowError(
            "Facebook's text editor was not found in the open dialog. "
            "No post was submitted; the composer layout needs inspection."
        )

    def matching_profile_links(self) -> set[str] | None:
        posts = matching_profile_posts(
            self.page, self.profile_url, self.caption or "", min(self.timeout, 12000),
            video=self.video,
        )
        return set(posts) if posts is not None else None

    def attachment_count(self, names) -> int:
        # Facebook may use generic preview labels rather than the uploaded filename.
        # Count previews, including the extra-photo tile in a multi-photo grid, not avatars.
        return self.dialog.evaluate('''(root, names) => {
          const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
          const images = [...root.querySelectorAll('img,[role="img"]')].filter(visible).filter(image => {
            const label = image.getAttribute('alt') || image.getAttribute('aria-label') || '';
            const rect = image.getBoundingClientRect();
            // The author avatar and toolbar icons can themselves be inline data images.
            if (rect.width <= 64 && rect.height <= 64 &&
                /^(?:your )?profile (?:picture|photo)$/i.test(label)) return false;
            const control = image.closest('button,[role="button"]');
            return !(control && rect.width <= 48 && rect.height <= 48 &&
              /^(?:Photo\\/video|Feeling\\/activity|Tag people|Check in|Emoji|GIF|More|Background options)$/i
                .test(control.getAttribute('aria-label') || control.innerText.trim()));
          });
          const named = images.filter(image => names.includes(image.getAttribute('alt') || image.getAttribute('aria-label'))).length;
          const local = images.filter(image => {
            const source = image.currentSrc || image.getAttribute('src') || getComputedStyle(image).backgroundImage;
            return /(?:^|url\\(["']?)(?:blob:|data:image\\/)/i.test(source || '') && (image.tagName !== 'IMG' || image.naturalWidth > 0);
          }).length;
          const previews = images.filter(image => {
            const rect = image.getBoundingClientRect();
            return rect.width >= 72 && rect.height >= 72 &&
              (image.tagName !== 'IMG' || image.naturalWidth > 0);
          }).length;
          const extra = previews ? [...root.querySelectorAll('*')].filter(visible).reduce((count, node) => {
            if (node.children.length || !/^\\+\\d{1,2}$/.test(node.textContent.trim())) return count;
            return Math.max(count, Number(node.textContent.trim().slice(1)));
          }, 0) : 0;
          const controls = [...root.querySelectorAll('button,[role="button"]')].filter(visible);
          const declared = controls.reduce((count, button) => {
            const label = button.getAttribute('aria-label') || button.innerText || '';
            const match = label.match(/^Photo\\/video,\\s*(\\d+)\\s*added$/i);
            return Math.max(count, match ? Number(match[1]) : 0);
          }, 0);
          const removals = controls
            .filter(button => /^remove (?:this |attached )?(?:image|photo|media)(?:\\s+\\d+|$)/i.test(button.getAttribute('aria-label') || button.innerText)).length;
          return Math.max(named, local, removals, declared, previews + extra - (extra ? 1 : 0));
        }''', names, timeout=min(self.timeout, 2000))

    def attach_media(self, post: ImagePost) -> None:
        photo = self.dialog.get_by_role('button', name='Photo/video', exact=True).filter(visible=True)
        if photo.count() == 1:
            photo.click(timeout=min(self.timeout, 10000))
        file_type = "video" if post.video else "image"
        file_input = self.dialog.locator(f'input[type="file"][accept*="{file_type}"]').first
        try:
            file_input.wait_for(state='attached', timeout=min(self.timeout, 15000))
            file_input.set_input_files(
                [str(file) for file in post.attachments], timeout=min(self.timeout, 15000)
            )
        except PlaywrightTimeoutError as exc:
            raise WorkflowError('Facebook did not open the media upload control. No post was submitted.') from exc
        if post.video:
            try:
                self.dialog.locator("video").filter(visible=True).first.wait_for(timeout=self.timeout)
            except PlaywrightTimeoutError as exc:
                raise WorkflowError("Facebook did not show the attached video. No post was submitted.") from exc
            return
        names = [image.name for image in post.images]
        deadline = time.monotonic() + min(self.timeout, 30000) / 1000
        while time.monotonic() < deadline:
            if self.attachment_count(names) >= len(names):
                return
            self.page.wait_for_timeout(250)
        raise WorkflowError('Facebook did not show all attached photos. No post was submitted.')

    def _open_prompt(self) -> None:
        # Facebook can keep an inactive copy of the prompt during Page switches.
        # Test actionability without clicking. Only one real click is allowed.
        prompts = self.page.get_by_role("button", name=COMPOSER_PROMPT).filter(visible=True)
        deadline = time.monotonic() + min(self.timeout, 30000) / 1000
        while time.monotonic() < deadline:
            for prompt in prompts.all():
                remaining = int((deadline - time.monotonic()) * 1000)
                if remaining <= 0:
                    break
                try:
                    if not prompt.is_enabled(timeout=min(remaining, 1000)):
                        continue
                    prompt.click(trial=True, timeout=min(remaining, 1200))
                except PlaywrightTimeoutError:
                    continue
                prompt.click(timeout=min(self.timeout, 10000))
                return
            self.page.wait_for_timeout(150)
        raise WorkflowError("The Facebook post button was blocked "
                            "or unavailable. No post was submitted.")

    def open_empty_editor(self) -> None:
        step = "opening the post button"
        try:
            self._open_prompt()
            step = "loading the post editor"
            self.wait_for_composer()
            step = "checking the editor for existing drafts"
            self._check_draft()
        except PlaywrightTimeoutError as error:
            raise WorkflowError(f"Facebook timed out while {step}. No post was submitted.") from error

    def _check_draft(self) -> None:
        if self.editor.inner_text().strip() or self.editor.locator("img, [data-lexical-decorator]").count():
            raise WorkflowError("An existing Facebook draft contains text or inline content. "
                                "Review it on Facebook first. No post was submitted.")
        if self.attachment_count([]) or self.dialog.locator("video").filter(visible=True).count():
            raise WorkflowError("Facebook showed possible media in the editor before upload. "
                                "Review the Page draft first. No post was submitted.")

    def prepare(self, post: ImagePost) -> None:
        self.validate(post)
        self.caption = post.caption
        self.video = bool(post.video)
        self.profile_url = self.target_page_url or own_profile_url(self.page)
        if self.profile_url:
            self.previous_links = self.matching_profile_links()
        self.open_empty_editor()
        self.editor.fill(post.caption)
        expect(self.editor).to_have_text(post.caption, use_inner_text=True)
        if post.attachments:
            self.attach_media(post)
        expect(self.editor).to_have_text(post.caption, use_inner_text=True)
        if post.video and not self.dialog.locator("video").filter(visible=True).count():
            raise WorkflowError("Facebook did not retain the video. No post was submitted.")
        if post.images and self.attachment_count([image.name for image in post.images]) < len(post.images):
            raise WorkflowError('Facebook did not retain all attached photos. No post was submitted.')
        if not self.submit_button.count():
            next_button = self.dialog.get_by_role("button", name="Next", exact=True).filter(visible=True)
            if next_button.count() != 1:
                raise WorkflowError("Facebook did not show the final review step. No post was submitted.")
            expect(next_button).to_be_enabled(timeout=self.timeout)
            next_button.click()
        expect(self.submit_button).to_be_enabled(timeout=self.timeout)

    def publish(self) -> str:
        confirmation = self.page.get_by_role("link", name=re.compile(r"^View (?:post|reel)$", re.I))
        old = set(confirmation.evaluate_all("(els) => els.map(e => e.href)"))
        self.submit_button.click()
        try:
            confirmation.filter(visible=True).last.wait_for(
                state="visible", timeout=min(self.timeout, 30_000 if self.video else 10_000)
            )
            href = confirmation.filter(visible=True).last.get_attribute("href") or ""
            url = facebook_post_url(href)
            if url and urljoin(self.page.url, href) not in old:
                return url
        except PlaywrightTimeoutError:
            pass
        if self.profile_url and self.previous_links is not None:
            matching = self.matching_profile_links()
            new_links = matching - self.previous_links if matching is not None else set()
            if len(new_links) == 1:
                return new_links.pop()
        raise WorkflowError(
            "Post was clicked but Facebook did not provide a confirmation link. "
            "Use Check Facebook for post to verify the result."
        )
