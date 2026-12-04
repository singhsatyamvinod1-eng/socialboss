"""UI checks with intercepted fixture APIs; never touches social accounts."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

PUBLIC = Path(__file__).resolve().parents[1] / "public"
post = dict(id="11111111-1111-4111-8111-111111111111", platform="facebook", status="published",
            text="Welcome to the community", postUrl="https://www.facebook.com/fixture/posts/123",
            media=[], createdAt="2026-09-29T10:00:00Z", publishedAt="2026-09-29T10:01:00Z",
            scheduledAt=None, timezone="Asia/Kolkata", folder="2026-09-29/fixture", error=None)
instagram = {**post, "id": "22222222-2222-4222-8222-222222222222", "platform": "instagram",
             "postUrl": None, "updatedAt": post["publishedAt"]}
snapshot = dict(comments=[], syncedAt=None)
requests = []

def route_request(route):
    path = route.request.url.split("socialboss.test", 1)[1].split("?", 1)[0]
    if path == "/api/state":
        return route.fulfill(json=dict(token="fixture", posts=[post, instagram], accounts=[], worker=None,
            features=dict(engagement=True, clearSession=True), storageRoot="fixture", timezone="Asia/Kolkata"))
    if path == f"/api/posts/{instagram['id']}/recover-link":
        assert route.request.method == "POST"
        instagram.update(postUrl="https://www.instagram.com/p/fixture/", updatedAt="2026-09-29T10:03:00Z")
        return route.fulfill(json=dict(post=instagram))
    if path.endswith("/engagement"):
        if route.request.method == "POST":
            body = route.request.post_data_json
            requests.append(body)
            snapshot.update(comments=[dict(id="c1", author="Alice", text="<script>hello</script>", actionable=True)],
                            syncedAt="2026-09-29T10:02:00Z", canLike=True, liked=body['action']=='like')
            return route.fulfill(json=dict(status="confirmed", message="Action confirmed.", snapshot=snapshot))
        return route.fulfill(json=snapshot)
    file = PUBLIC / ("index.html" if path == "/" else path.lstrip("/"))
    types = {".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".svg":"image/svg+xml"}
    return route.fulfill(body=file.read_bytes(), content_type=types.get(file.suffix,"text/plain"))

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport=dict(width=1440,height=1000))
    errors=[]
    page.on("pageerror",lambda error: errors.append(str(error)))
    page.route("http://socialboss.test/**", route_request)
    page.goto("http://socialboss.test/#posts")
    row = lambda record: page.locator(f'#all-posts [data-post="{record["id"]}"]')
    row(post).get_by_role("button", name="Comments", exact=True).click()
    page.get_by_role("button",name="Sync comments",exact=True).click()
    page.get_by_text("Alice",exact=True).wait_for()
    assert page.locator('#comments-list script').count()==0
    page.get_by_role("button",name="Reply",exact=True).click()
    page.locator('#comment-text').fill("Thanks, Alice")
    page.get_by_role("button",name="Send comment",exact=True).click()
    page.wait_for_function("document.querySelector('#comment-text').value === ''")
    assert requests[-1] == dict(action="reply",commentId="c1",text="Thanks, Alice")
    page.get_by_role("button",name="Like post",exact=True).click()
    page.get_by_role("button",name="Liked",exact=True).wait_for()
    assert page.get_by_role("button",name="Liked",exact=True).is_disabled()
    page.set_viewport_size(dict(width=390,height=844))
    assert page.locator('#sync-comments').is_visible()
    page.keyboard.press("Escape")
    row(instagram).get_by_role("button", name="Comments", exact=True).click()
    assert not page.get_by_role("button", name="Sync comments", exact=True).is_visible()
    page.get_by_role("button", name="Recover post link").click()
    page.get_by_role("button", name="Sync comments", exact=True).wait_for()
    assert page.get_by_role("link", name="View on Instagram").get_attribute("href") == instagram["postUrl"]
    assert not errors, errors
    browser.close()
print("PASS: sync, escaped comments, reply targeting, like state, mobile UI, and link recovery.")
