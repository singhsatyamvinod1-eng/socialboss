"""Prepare an X post and capture its permalink after a single submission."""

from datetime import UTC, datetime
import re
from urllib.parse import urlparse

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page, expect
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.x_publication import XSubmissionCheck, check_profile, profile_handle, status_url
from linkedin_automation.post import ImagePost


class XComposer:
    def __init__(self, page: Page, timeout_ms: int = 60_000) -> None:
        self.page = page
        self.timeout = timeout_ms
        self.dialog = page.get_by_role("dialog").filter(
            has=page.locator('[data-testid="tweetTextarea_0"]')
        ).filter(visible=True).last
        self.editor = self.dialog.locator('[data-testid="tweetTextarea_0"]')

    @staticmethod
    def validate(post: ImagePost) -> None:
        # Conservative Unicode budget; X's enabled Post button is authoritative
        # for URL shortening and emoji weighting.
        if len(post.caption.encode("utf-16-le")) // 2 > 280:
            raise WorkflowError("Keep X captions within this tool's 280-character limit.")
        if len(post.images) > 4:
            raise WorkflowError("X supports up to four photos in this tool.")
        if any(image.suffix.lower() not in {".png", ".jpg", ".jpeg"}
               or image.stat().st_size > 5 * 1024 ** 2 for image in post.images):
            raise WorkflowError("Use PNG or JPEG photos under 5 MB for X.")

    def prepare(self, post: ImagePost) -> None:
        self.validate(post)
        self.page.goto("https://x.com/compose/post", wait_until="domcontentloaded")
        self.editor.wait_for(state="visible", timeout=self.timeout)
        if self.editor.inner_text().strip() or self.dialog.locator(
            '[data-testid="attachments"]'
        ).count():
            raise WorkflowError("An existing X draft is open. Save or discard it first.")
        self.editor.fill(post.caption)
        expect(self.editor).to_have_text(post.caption, use_inner_text=True)
        file_input = self.dialog.locator('input[type="file"][data-testid="fileInput"]')
        if post.video:
            self.attach_video(file_input, post.video)
        elif post.images:
            file_input.set_input_files([str(file) for file in post.images], timeout=self.timeout)
            expect(self.dialog.locator('[data-testid="attachments"] img')).to_have_count(
                len(post.images), timeout=self.timeout
            )
        expect(self.dialog.locator('[data-testid="tweetButton"]')).to_be_enabled(
            timeout=self.timeout
        )
        self.post = post

    def attach_video(self, file_input, video) -> None:
        failures = []

        def record_failure(response):
            url = urlparse(response.url)
            if (response.status >= 400 and url.hostname in {"upload.x.com", "upload.twitter.com"}
                    and url.path.endswith("/media/upload.json")):
                failures.append(response)

        preview = self.dialog.locator('[data-testid="attachments"] video').filter(visible=True)
        error = self.dialog.get_by_text(re.compile(rf"^{re.escape(video.name)}\s*:", re.I))
        error = error.filter(visible=True)
        progress = self.dialog.locator('[data-testid="attachments"] [role="progressbar"]')
        button = self.dialog.locator('[data-testid="tweetButton"]')
        self.page.on("response", record_failure)
        try:
            file_input.set_input_files(str(video), timeout=self.timeout)
            preview.or_(error).first.wait_for(timeout=self.timeout)
            if not error.count() and not failures:
                expect(progress.filter(visible=True)).to_have_count(0, timeout=self.timeout)
                expect(button).to_be_enabled(timeout=self.timeout)
        except (AssertionError, PlaywrightTimeoutError) as exc:
            raise WorkflowError("X did not finish preparing the video. No post was submitted.") from exc
        finally:
            self.page.remove_listener("response", record_failure)
        for failure in failures:
            try:
                payload = failure.json()
                errors = payload.get("errors", []) if isinstance(payload, dict) else []
                if any(isinstance(item, dict) and item.get("code") == 64 for item in errors):
                    raise WorkflowError("X says this account is suspended and cannot upload videos.")
            except (PlaywrightError, ValueError, TypeError):
                pass
        if any(failure.status in {401, 403} for failure in failures):
            raise WorkflowError("X denied the video upload. Verify the connection in Accounts.")
        if failures or error.count() or not preview.count():
            raise WorkflowError("X rejected the video upload. Check the file and try again.")

    def publish(self) -> str:
        # Ignore any older success toast before making the one reserved click.
        notices = self.page.locator('[data-testid="toast"], [role="alert"], [role="status"]')
        links = notices.locator('a[href*="/status/"]')
        old_links = {status_url(url) for url in links.evaluate_all('(links) => links.map(link => link.href)')}
        old_messages = set(notices.all_inner_texts())
        try:
            handle = profile_handle(self.page, min(1200, self.timeout))
        except PlaywrightTimeoutError:
            handle = None
        attempted_at = datetime.now(UTC).isoformat()
        notice_error = None
        with XSubmissionCheck(self.page) as submission:
            self.dialog.locator('[data-testid="tweetButton"]').click(timeout=self.timeout)
            elapsed = 0
            while elapsed <= min(self.timeout, 12000):
                for link in links.filter(visible=True).all():
                    url = status_url(link.get_attribute('href'), self.page.url, handle)
                    if url and url not in old_links:
                        return url
                for message in notices.filter(visible=True).all_inner_texts():
                    if message in old_messages:
                        continue
                    if re.search(r'already said that|duplicate post', message, re.I):
                        notice_error = 'X reported this caption as a duplicate.'
                    elif re.search(r'verify your|account is (?:locked|limited|suspended)', message, re.I):
                        notice_error = 'X displayed an account verification or restriction notice.'
                    elif re.search(r'(?:failed to (?:send|post)|could not (?:send|post)|(?:unable|not allowed) to post|something went wrong)', message, re.I):
                        notice_error = 'X displayed a posting error.'
                if notice_error or submission.http_status is not None and submission.http_status >= 400:
                    break
                self.page.wait_for_timeout(200)
                elapsed += 200
            rejection = submission.rejection() or notice_error
            diagnostic = submission.diagnostic()
        if rejection:
            raise WorkflowError(f'{rejection} Check X before retrying; this attempt will not be submitted again.')
        if handle or self.timeout >= 12000:
            outcome = check_profile(self.page, self.post, attempted_at, handle=handle)
            if outcome['status'] == 'published':
                return outcome['post_url']
        raise WorkflowError(
            f"{diagnostic} Check X before retrying; this attempt will not be submitted again."
        )
