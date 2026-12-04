"""Verify the PC dashboard exposes a one-time phone code without a live tunnel."""

import json
import os
import re
from pathlib import Path
import shutil
import subprocess

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
node = shutil.which("node")
server = subprocess.Popen(
    [node, str(ROOT / "tests/ui-server.js"), "0"], cwd=ROOT,
    env={**os.environ, "SOCIALBOSS_UI_PHONE_TEST": "1"},
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
)
try:
    details = json.loads(server.stdout.readline())
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto(details["url"] + "#accounts")
        expect(page.locator("#phone-access-code")).to_be_visible()
        page.locator("#phone-access-code").click()
        expect(page.locator("#phone-access-details")).to_be_visible()
        expect(page.locator("#phone-access-secret")).to_have_text(re.compile(r"\d{5} \d{5}"))
        assert page.locator("#phone-access-url").get_attribute("href") == (
            "https://socialboss-test.example.ts.net"
        )
        phone = browser.new_context(user_agent=(
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
            "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 "
            "Mobile/15E148 Safari/604.1"
        ))
        phone.add_init_script(
            "window.SOCIALBOSS_PHONE_ORIGIN = 'https://socialboss-test.example.ts.net';"
        )
        phone_page = phone.new_page()
        phone_page.route("https://socialboss-test.example.ts.net/**", lambda route: route.fulfill(
            status=200, content_type="text/html", body="phone dashboard"
        ))
        phone_page.goto(details["url"] + "#feed")
        expect(phone_page).to_have_url("https://socialboss-test.example.ts.net/#feed")
        phone.close()
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
