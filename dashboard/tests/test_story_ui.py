"""Isolated Story UI smoke test; the fixture cannot publish to real accounts."""

import base64
import json
import os
from pathlib import Path
import shutil
import subprocess

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
node = shutil.which("node")
server = subprocess.Popen(
    [node, str(ROOT / "tests/ui-server.js"), "0"], cwd=ROOT,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
)
try:
    details = json.loads(server.stdout.readline())
    image = Path(details["root"]) / "story.png"
    image.write_bytes(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg=="
    ))
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(details["url"] + "#stories")
        expect(page.locator("#view-stories")).to_be_visible()
        page.locator("#view-stories .new-story").click()
        expect(page.locator("#composer-title")).to_have_text("Create a story")
        expect(page.locator('#platform-options input[value="instagram"]')).to_be_checked()
        expect(page.locator('#platform-options input[value="facebook"]')).to_be_checked()
        expect(page.locator('[data-platform-option="linkedin"]')).to_be_hidden()
        page.locator("#image-input").set_input_files(str(image))
        page.get_by_role("button", name="Save draft", exact=True).click()
        expect(page.locator("#story-list .post-row")).to_have_count(2)
        expect(page.locator("#story-list .post-meta").first).to_contain_text("Story")
        page.get_by_role("link", name="Posts", exact=True).click()
        expect(page.locator("#view-posts h1")).to_have_text("Posts.")
        expect(page.locator("#all-posts .post-row")).to_have_count(0)
        expect(page.locator("#nav-post-count")).to_have_text("0")
        expect(page.locator("#view-posts .new-story")).to_have_count(0)
        page.locator("#view-posts .new-post").first.click()
        expect(page.locator('input[name="placement"][value="post"]')).to_be_checked()
        expect(page.locator('input[name="placement"][value="story"]')).to_be_hidden()
        page.get_by_label("Your message").fill("Regular post, separate from stories.")
        page.get_by_role("button", name="Save draft", exact=True).click()
        expect(page.locator("#all-posts .post-row")).to_have_count(1)
        expect(page.locator("#nav-post-count")).to_have_text("1")
        page.get_by_role("link", name="Overview", exact=True).click()
        expect(page.locator("#recent-posts .post-row")).to_have_count(1)
        page.get_by_role("link", name="Meta stories", exact=True).click()
        expect(page.locator("#story-list .post-row")).to_have_count(2)
        assert not errors, errors
        print("Passed: story creation and separate Posts / Meta stories libraries.")
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
