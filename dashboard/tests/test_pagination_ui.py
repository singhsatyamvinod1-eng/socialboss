"""Check compact listing controls against an isolated Socialboss server."""

import json
import os
from pathlib import Path
import shutil
import subprocess

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
node = shutil.which("node") or str(
    Path.home() / ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe"
)
server = subprocess.Popen(
    [node, str(ROOT / "tests/ui-server.js"), "0"], cwd=ROOT,
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
)
try:
    url = json.loads(server.stdout.readline())["url"]
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 850})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.locator("#connection-label")).to_have_text("Test workspace")
        result = page.evaluate("""async () => {
          const { token } = await (await fetch('/api/state')).json();
          const responses = [];
          for (let i = 0; i < 11; i++) {
            const response = await fetch('/api/posts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Socialboss-Token': token },
              body: JSON.stringify({ requestId: crypto.randomUUID(), platforms: ['linkedin'],
                text: `Pagination item ${i}`, mode: 'draft', timezone: 'Asia/Kolkata' })
            });
            responses.push(response.status);
          }
          return responses;
        }""")
        assert result == [201] * 11, result
        page.reload()
        page.get_by_role("link", name="Posts", exact=False).first.click()
        expect(page.locator("#all-posts .post-row")).to_have_count(8)
        expect(page.locator("#all-posts .list-pagination")).to_contain_text("Page 1 of 2")
        page.locator("#all-posts [aria-label='Next page']").click()
        expect(page.locator("#all-posts .post-row")).to_have_count(3)
        expect(page.locator("#all-posts .list-pagination")).to_contain_text("Page 2 of 2")
        page.locator("#post-search").fill("Pagination item 10")
        expect(page.locator("#all-posts .post-row")).to_have_count(1)
        expect(page.locator("#all-posts .list-pagination")).to_have_count(0)
        page.locator("#post-search").fill("")
        expect(page.locator("#all-posts .post-row")).to_have_count(8)
        page.select_option("#status-filter", "draft")
        expect(page.locator("#status-filter")).to_have_value("draft")
        expect(page.locator("#all-posts .post-row")).to_have_count(8)
        assert not errors, errors
        browser.close()
    print(json.dumps({"result": "passed", "checks": "pagination, search reset, quick filter, console"}))
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except subprocess.TimeoutExpired:
        server.kill()
