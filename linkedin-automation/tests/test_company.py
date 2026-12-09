"""Company targeting must fail closed before a personal post can be submitted."""

import pytest

from linkedin_automation.config import Settings
from linkedin_automation.errors import WorkflowError
from linkedin_automation.pages.company import CompanyPage
from linkedin_automation.workflows import run_workflow


TARGET = "https://www.linkedin.com/company/idsspl-technology-pvt-ltd/"
ADMIN = "https://www.linkedin.com/company/112565186/admin/dashboard/"


def test_company_alternate_admin_controls(page, tmp_path):
    html = admin_html("IDSSPL Technologies Pvt. Ltd.").replace(
        '<a href="#" onclick="showPost()">Create</a>', '<button onclick="showPost()">Create</button>'
    ).replace(">Page posts<", ">Posts<")
    page.route(ADMIN, lambda route: route.fulfill(body=html, content_type="text/html"))
    page.goto(ADMIN)
    company = CompanyPage(page, Settings(tmp_path, headless=True, navigation_timeout_ms=1500))
    assert company.open_post_composer().editor.is_visible()


@pytest.mark.parametrize("html", [
    "<h1>Other Company</h1>", "<h1>IDSSPL Technologies Pvt. Ltd.</h1><button>Create</button>",
])
def test_unverified_admin_controls_fail_closed(page, tmp_path, html):
    page.route(ADMIN, lambda route: route.fulfill(body=html, content_type="text/html"))
    page.goto(ADMIN)
    with pytest.raises(WorkflowError, match="could not verify its publishing controls"):
        CompanyPage(page, Settings(tmp_path, headless=True, navigation_timeout_ms=300)).wait_until_ready()


def admin_html(company="IDSSPL Technologies Pvt. Ltd"):
    return f"""<h1>{company}</h1><a href="#" onclick="showPost()">Create</a>
    <a href="/company/112565186/admin/page-posts/published">Page posts</a>
    <button role="menuitem" id="post" hidden onclick="showComposer()">Post</button>
    <div role="dialog" id="composer" hidden><span id="author">{company}</span>
      <div contenteditable="true"></div><button>Post</button></div>
    <script>
      function showPost() {{ document.querySelector('#post').hidden = false; }}
      function showComposer() {{ document.querySelector('#composer').hidden = false; }}
    </script>"""


def test_company_composer_requires_company_author(page, tmp_path):
    page.route(ADMIN, lambda route: route.fulfill(body=admin_html(), content_type="text/html"))
    company = CompanyPage(page, Settings(tmp_path, navigation_timeout_ms=1000))
    page.goto(ADMIN)
    assert company.open_post_composer().editor.is_visible()


def test_company_current_create_dialog_opens_company_post(page, tmp_path):
    html = f'''<h1>IDSSPL Technologies Pvt. Ltd</h1>
    <a href="#" onclick="document.querySelector('#create').hidden=false">Create</a>
    <a href="/company/112565186/admin/page-posts/published">Page posts</a>
    <div role="dialog" aria-label="Create" id="create" hidden>
      <a href="#" onclick="document.querySelector('#composer').hidden=false">Start a post Share content to connect with your followers</a>
    </div>
    <div role="dialog" id="composer" hidden><span>IDSSPL Technologies Pvt. Ltd</span>
      <div contenteditable="true"></div><button>Post</button></div>'''
    page.route(ADMIN, lambda route: route.fulfill(body=html, content_type="text/html"))
    page.goto(ADMIN)
    company = CompanyPage(page, Settings(tmp_path, navigation_timeout_ms=1000))
    assert company.open_post_composer().editor.is_visible()


def test_company_composer_rejects_personal_author(page, tmp_path):
    page.route(ADMIN, lambda route: route.fulfill(body=admin_html().replace(
        '<span id="author">IDSSPL Technologies Pvt. Ltd</span>',
        '<span id="author">Personal profile</span>'), content_type="text/html"))
    company = CompanyPage(page, Settings(tmp_path, navigation_timeout_ms=1000))
    page.goto(ADMIN)
    with pytest.raises(WorkflowError, match="did not show the IDSSPL Company Page"):
        company.open_post_composer()


def test_company_rejects_unrelated_target(page, tmp_path):
    company = CompanyPage(page, Settings(tmp_path))
    with pytest.raises(WorkflowError, match="URL is invalid"):
        company.open("https://www.linkedin.com/company/other-company/")


def test_company_link_opens_admin_route(page, tmp_path):
    page.route(ADMIN, lambda route: route.fulfill(body=admin_html(), content_type="text/html"))
    company = CompanyPage(page, Settings(tmp_path))
    company.open(TARGET)
    assert page.url == ADMIN
    company.open(ADMIN)
    assert page.url == ADMIN


def test_fresh_company_login_opens_sign_in_with_admin_return(page, tmp_path):
    login_url = "https://www.linkedin.com/login/?session_redirect=https%3A%2F%2Fwww.linkedin.com%2Fcompany%2F112565186%2Fadmin%2Fdashboard%2F"
    page.route(login_url, lambda route: route.fulfill(body='<input aria-label="Email or phone">', content_type="text/html"))
    company = CompanyPage(page, Settings(tmp_path, fresh_login=True))
    company.open(ADMIN)
    assert page.url == login_url


def test_company_login_reports_wrong_account_immediately(page, tmp_path):
    denied = "https://www.linkedin.com/company/no-access/"
    page.route(denied, lambda route: route.fulfill(body="No access", content_type="text/html"))
    page.goto(denied)
    company = CompanyPage(page, Settings(tmp_path, login_timeout_ms=1000))
    with pytest.raises(WorkflowError, match="Switch account and sign in as Satyam Singh"):
        company.wait_until_ready()


def test_company_login_reports_google_rejection(page, tmp_path):
    rejected = "https://accounts.google.com/v3/signin/rejected?continue=linkedin"
    page.context.route(rejected, lambda route: route.fulfill(body="Couldn't sign you in", content_type="text/html"))
    popup = page.context.new_page()
    popup.goto(rejected)
    company = CompanyPage(page, Settings(tmp_path, login_timeout_ms=1000))
    with pytest.raises(WorkflowError, match="Use LinkedIn's Email or phone and Password fields"):
        company.wait_until_ready()


def test_company_login_reports_closed_window(page, tmp_path):
    company = CompanyPage(page, Settings(tmp_path, login_timeout_ms=1000))
    page.close()
    with pytest.raises(WorkflowError, match="sign-in window closed before Socialboss verified"):
        company.wait_until_ready()


def test_company_login_verifies_admin_without_personal_feed(page, tmp_path):
    page.route(ADMIN, lambda route: route.fulfill(body=admin_html(), content_type="text/html"))
    run_workflow("login", page, Settings(tmp_path, headless=True),
                 linkedin_company_url=ADMIN)
    assert page.url == ADMIN
    assert (tmp_path / "session.json").exists()
