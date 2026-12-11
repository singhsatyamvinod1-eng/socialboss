"""Run with the existing Python venv. Uses an isolated server with no real publisher."""

import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from datetime import datetime, timedelta

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
artifacts = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "test-artifacts"
artifacts.mkdir(parents=True, exist_ok=True)
node = shutil.which("node") or str(
    Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe"
)
server = subprocess.Popen(
    [node, str(ROOT / "tests/ui-server.js"), "0"], cwd=ROOT,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
)
try:
    details = json.loads(server.stdout.readline())
    data_root = Path(details["root"])
    png = data_root / "test-image.png"
    png.write_bytes(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=="
    ))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, device_scale_factor=1)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.goto(details["url"])
        expect(page.locator("#connection-label")).to_have_text("Test workspace")
        page.get_by_role("link", name="Posts", exact=True).click()
        page.get_by_role("button", name="Create a post", exact=True).first.click()
        page.locator('.platform-option:has(input[value="x"])').click()
        caption = "A new idea, with room to grow.\n\n<script>Visible as text.</script>"
        page.get_by_label("Your message").fill(caption)
        page.locator("#image-input").set_input_files(str(png))
        expect(page.locator("#media-thumbnails img")).to_have_count(1)
        expect(page.locator("#preview-text")).to_have_text(caption)
        page.screenshot(path=str(artifacts / "composer-desktop.png"), full_page=True)
        with page.expect_response(lambda response: response.url.endswith("/api/posts") and response.request.method == "POST") as saved:
            page.get_by_role("button", name="Save draft", exact=True).click()
        assert saved.value.status == 201
        posts = saved.value.json()["posts"]
        expect(page.locator("#composer-dialog")).not_to_be_visible()
        expect(page.locator("#all-posts .post-row")).to_have_count(2)
        assert len({post["folder"] for post in posts}) == 2
        for post in posts:
            folder = data_root / "posts" / post["folder"]
            assert json.loads((folder / "post.json").read_text())["text"] == caption
            assert (folder / "media/image-01.png").read_bytes() == png.read_bytes()
        linkedin = next(post for post in posts if post["platform"] == "linkedin")
        page.locator(f'#all-posts [data-details="{linkedin["id"]}"]').click()
        page.get_by_role("button", name="Edit post", exact=True).click()
        page.get_by_label("Your message").fill("Scheduled after review.")
        page.locator('.delivery-options label').filter(has_text="Schedule").click()
        schedule = datetime.now() + timedelta(days=2)
        page.locator("#schedule-date").fill(schedule.strftime("%Y-%m-%d"))
        page.locator("#schedule-time").fill("14:30")
        with page.expect_response(lambda response: response.request.method == "PATCH") as saved:
            page.get_by_role("button", name="Schedule post", exact=True).click()
        updated = saved.value.json()["post"]
        assert updated["status"] == "scheduled"
        assert updated["date"] == schedule.strftime("%Y-%m-%d")
        assert not (data_root / "posts" / linkedin["folder"]).exists()
        assert (data_root / "posts" / updated["folder"] / "media/image-01.png").exists()
        page.locator(f'#all-posts [data-details="{linkedin["id"]}"]').click()
        page.get_by_role("button", name="Cancel post", exact=True).click()
        expect(page.locator("#details-content .badge")).to_have_text("Cancelled")
        page.get_by_role("button", name="Close details").click()
        page.get_by_role("link", name="Overview").click()
        page.screenshot(path=str(artifacts / "overview-desktop.png"), full_page=True)
        page.get_by_role("link", name="Accounts", exact=True).click()
        expect(page.locator(".account-card")).to_have_count(5)
        expect(page.locator('.account-card:has([data-connect="x"])').get_by_role("button", name="Connect account")).to_be_enabled()
        linkedin_card = page.locator('.account-card[data-account="linkedin"]')
        instagram_card = page.locator('.account-card[data-account="instagram"]')
        expect(instagram_card.get_by_role('link', name='@idsspl_official')).to_have_attribute(
            'href', 'https://www.instagram.com/idsspl_official/'
        )
        expect(instagram_card.get_by_text('Official profile:', exact=False)).to_be_visible()
        expect(instagram_card.get_by_role('button', name='Verify / reconnect')).to_be_enabled()
        instagram_card.get_by_role('button', name='Clear saved session', exact=True).click()
        expect(page.get_by_role('dialog', name='Clear Instagram session?')).to_be_visible()
        page.get_by_role('button', name='Keep session', exact=True).click()
        expect(instagram_card.locator('.badge')).to_have_text('Session saved')
        instagram_card.get_by_role('button', name='Clear saved session', exact=True).click()
        page.locator('#confirm-clear-session').click()
        expect(instagram_card.locator('.badge')).to_have_text('Not connected')
        expect(instagram_card.get_by_role('button', name='Connect account', exact=True)).to_be_enabled()
        expect(instagram_card.get_by_role('button', name='Clear saved session', exact=True)).to_be_disabled()
        expect(linkedin_card.locator('.badge')).to_have_text('Session saved')
        linkedin_card.get_by_role("button", name="Clear saved session", exact=True).click()
        expect(page.get_by_role("dialog", name="Clear LinkedIn session?")).to_be_visible()
        page.get_by_role("button", name="Keep session", exact=True).click()
        expect(linkedin_card.locator(".badge")).to_have_text("Session saved")
        linkedin_card.get_by_role("button", name="Clear saved session", exact=True).click()
        with page.expect_response(lambda response: response.url.endswith('/clear-session')) as cleared:
            page.locator('#confirm-clear-session').click()
        assert cleared.value.status == 200
        expect(page.locator('#clear-session-dialog')).not_to_be_visible()
        expect(linkedin_card.locator('.badge')).to_have_text('Not connected')
        expect(linkedin_card.get_by_role('button', name='Connect account', exact=True)).to_be_enabled()
        expect(linkedin_card.get_by_role('button', name='Clear saved session', exact=True)).to_be_disabled()
        page.get_by_role("link", name="Posts", exact=False).first.click()
        page.get_by_role("combobox", name="Filter platform").select_option("x")
        expect(page.locator("#all-posts .post-row")).to_have_count(1)
        page.get_by_role("combobox", name="Filter platform").select_option("all")
        page.reload()
        expect(page.locator("#all-posts .post-row")).to_have_count(2)
        page.set_viewport_size({"width": 390, "height": 844})
        page.get_by_role("link", name="Overview").click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Mobile page overflows"
        page.screenshot(path=str(artifacts / "overview-mobile.png"), full_page=True)
        page.get_by_role("link", name="Posts", exact=True).click()
        page.get_by_role("button", name="Create a post", exact=True).first.click()
        page.get_by_label("Your message").fill("A text-only update from mobile.")
        page.screenshot(path=str(artifacts / "composer-mobile.png"), full_page=True)
        page.get_by_role("button", name="Save draft", exact=True).click()
        expect(page.locator("#composer-dialog")).not_to_be_visible()
        expect(page.locator("#all-posts .post-row")).to_have_count(3)
        page.get_by_role('button', name='Create a post', exact=True).first.click()
        page.locator('.platform-option:has(input[value="linkedin"])').click()
        page.locator('.platform-option:has(input[value="instagram"])').click()
        page.get_by_label('Your message').fill('An Instagram photo update.')
        page.locator('.delivery-options label').filter(has_text='Publish now').click()
        expect(page.get_by_role('button', name='Publish on Instagram', exact=True)).to_be_enabled()
        page.get_by_role('button', name='Publish on Instagram', exact=True).click()
        expect(page.locator('#form-error')).to_contain_text('photo or video')
        page.locator('#image-input').set_input_files(str(png))
        with page.expect_response(lambda response: response.url.endswith('/api/posts') and response.status == 201) as instagram_saved:
            page.get_by_role('button', name='Publish on Instagram', exact=True).click()
        instagram_post = instagram_saved.value.json()['posts'][0]
        assert instagram_post['platform'] == 'instagram'
        assert instagram_post['status'] == 'queued'
        expect(page.locator('#all-posts .post-row')).to_have_count(4)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Mobile post actions overflow'
        page.screenshot(path=str(artifacts / 'posts-delete-mobile.png'), full_page=True)
        cancelled_row = page.locator(f'#all-posts [data-post="{linkedin["id"]}"]')
        cancelled_folder = data_root / 'posts' / updated['folder']
        assert cancelled_folder.exists()
        cancelled_row.get_by_role('button', name='View post details').click()
        page.get_by_role('button', name='Delete post', exact=True).click()
        expect(page.get_by_role('dialog', name='Delete this LinkedIn post?')).to_be_visible()
        page.get_by_role('button', name='Keep post', exact=True).click()
        expect(page.locator('#details-dialog')).to_be_visible()
        page.get_by_role('button', name='Close details').click()
        cancelled_row.get_by_role('button', name='Delete saved post').click()
        expect(page.get_by_role('dialog', name='Delete this LinkedIn post?')).to_be_visible()
        assert cancelled_folder.exists()
        page.get_by_role('button', name='Keep post', exact=True).click()
        expect(cancelled_row).to_be_visible()
        cancelled_row.get_by_role('button', name='Delete saved post').click()
        page.screenshot(path=str(artifacts / 'delete-post-confirmation.png'), full_page=True)
        with page.expect_response(lambda response: response.url.endswith(f'/api/posts/{linkedin["id"]}/delete')) as deleted:
            page.locator('#confirm-delete-post').click()
        assert deleted.value.status == 200
        expect(page.locator('#all-posts .post-row')).to_have_count(3)
        assert not cancelled_folder.exists()
        page.reload()
        expect(page.locator(f'#all-posts [data-post="{linkedin["id"]}"]')).to_have_count(0)
        assert not errors, errors
        browser.close()
    print(json.dumps({"result": "passed", "checks": "multi-platform create, upload, edit, schedule, folder move, cancel, confirmed post deletion, session-clear confirmation/cancel/success, filters, reload, mobile, text-only, console", "artifacts": str(artifacts)}))
finally:
    server.terminate()
    server.wait(timeout=15)
