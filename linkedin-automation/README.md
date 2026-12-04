# LinkedIn automation

Python + Playwright foundation for LinkedIn workflows. It restores a saved login,
opens the feed, clicks **Start a post**, attaches an image, fills its caption, and
can publish the post. A successful publication records the LinkedIn post URL.

This Desktop copy has its own Python environment in `linkedin-automation/.venv`.
Double-click `Start-LinkedIn.bat` in the `socialboss` folder and choose **1** to log in and save the
session, or **2** to publish the prepared image and caption using the saved session. The window
stays open after completion so you can read success or error messages.

From a terminal, use `Start-LinkedIn.bat login` or `Start-LinkedIn.bat start-post`.
The batch launcher uses installed Chrome and looks for the project's `.venv`
first, then the prepared workspace `work/.venv`. Keep it next to the
`linkedin-automation` folder. The PowerShell launcher remains available:
`powershell -File .\Start-LinkedIn.ps1`.
Use the portable setup below when moving this project.

## Step 2: publish a prepared image and caption

The launchers read `socialboss/posts/post.json`. The included welcome post has:

```json
{
  "image": "welcome/welcome.png",
  "caption_file": "welcome/caption.txt"
}
```

Paths inside this file are relative to the JSON file. The image can be PNG, JPG,
JPEG, or WebP. The caption is a UTF-8 text file. Edit these files to prepare your
next post, then choose **2** in `Start-LinkedIn.bat`. This option publishes; it is
not a preview. It uses the signed-in profile and the current LinkedIn audience.

The welcome image was generated using Codex's built-in image generation tool.
The launcher posts prepared files; it does not generate new images automatically.

For a preview without publishing, run from the `linkedin-automation` directory:

```powershell
.\.venv\Scripts\python.exe -m linkedin_automation start-post --browser chrome --post-file ..\posts\post.json
```

Add `--publish --close-on-success` to publish and close after confirmation.
Omit `--post-file` to only open the composer. A pre-existing draft is left intact;
save or discard it yourself before preparing a different post.

The tool verifies that the media editor has received the image, clicks Next,
waits for the attachment preview, checks the caption, and clicks Post once.
Publication is confirmed by LinkedIn's **View post** link. A local record under
the session directory's `publications/` folder prevents a repeated click from
publishing the same image and caption twice. If confirmation is missing after a
click, the record remains `pending`; inspect LinkedIn before retrying. The tool
never automatically retries an uncertain submission.

## Setup

Requires Python 3.11 or later. Run from this project directory:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m playwright install chromium
.\.venv\Scripts\python.exe -m linkedin_automation start-post
```

On macOS/Linux, use `.venv/bin/python` in place of `.\.venv\Scripts\python.exe`.

## Sign in once and reuse the session

Start a login-only run from the `socialboss` folder:

```powershell
powershell -File .\Start-LinkedIn.ps1 -Command login -CloseOnSuccess
```

Sign in directly in the opened browser and complete any verification. When the
feed is ready, the tool saves the session and closes the browser. Subsequent
`login` and `start-post` runs restore the saved session before visiting LinkedIn.
You do not need to run `login` before each post.

The session file is stored at:

- Windows: `%LOCALAPPDATA%\LinkedInAutomation\sessions\default\session.json`
- macOS/Linux: `$XDG_STATE_HOME/linkedin-automation/sessions/default/session.json`,
  defaulting to `~/.local/state/linkedin-automation/sessions/default/session.json`.

This location stays the same when you change working directories or move the
project. `--profile-dir PATH` selects a different account's session directory.
Use only one active run per session directory to avoid competing writes.

The file contains cookies (including HttpOnly and session cookies), local storage,
and IndexedDB. No password is collected by the code. State is saved immediately
after the feed confirms sign-in, after the workflow, and on controlled shutdown
while the page remains available. If a page action fails, it also checkpoints
before waiting for you to close the error window, preserving a completed login.
A saved file alone is never treated as proof of authentication. Atomic replacement preserves the previous
complete checkpoint if a write fails. Closing the browser window keeps the most
recent checkpoint; using Ctrl+C or `--close-on-success` also attempts a final save.

Expiry dates are preserved exactly; Chromium ignores expired cookies. LinkedIn
is checked on every run, since it can invalidate a session before cookie expiry
(for example, after logout). A valid session skips manual sign-in. If LinkedIn
requires sign-in again, the visible browser waits for you; a headless run exits
with an actionable error. Successful reauthentication replaces the saved state.

Treat `session.json` as a credential. It is stored locally, its contents are not
logged, and session files are excluded by `.gitignore`. A corrupted file is
reported and preserved rather than silently discarded. The old browser cache
under `.state/linkedin/` is no longer used by the default configuration.

## Commands

```powershell
# Save a login session without opening the composer.
.\.venv\Scripts\python.exe -m linkedin_automation login --close-on-success

# Open the composer; allow more time to sign in.
.\.venv\Scripts\python.exe -m linkedin_automation start-post --login-timeout 900

# Use an installed browser with the tool's dedicated profile.
.\.venv\Scripts\python.exe -m linkedin_automation start-post --browser chrome

# Run a saved session and close after verifying the composer.
.\.venv\Scripts\python.exe -m linkedin_automation start-post --headless --close-on-success

# Keep separate accounts in separate automation profiles.
.\.venv\Scripts\python.exe -m linkedin_automation start-post --profile-dir .state/company
```

`--timeout` controls individual action waits, in seconds. `--verbose` prints
detailed failures. A visible browser stays open on workflow errors so the page
can be inspected; close its tab or press Ctrl+C to exit. Exit codes: 0 for success,
1 for a workflow/browser failure, 2 for invalid arguments, 130 for interruption.

If bundled Chromium fails on Windows with `spawn UNKNOWN` or a side-by-side
configuration error, use an installed Chrome with `--browser chrome` (or Edge
with `--browser msedge`). The prepared local shortcut already uses Chrome.

## Structure

```text
src/linkedin_automation/
  cli.py                 Argument parsing and process behavior
  config.py              Typed settings
  browser.py             Restore browser state and handle cleanup
  session.py             Atomic login-state storage
  errors.py              Actionable workflow errors
  post.py                Prepared image/caption input and publication records
  workflows.py           Sequences of page actions
  pages/feed.py          Feed navigation and Start a post locator
  pages/composer.py      Caption, image upload, and publication confirmation
tests/                   Offline tests using a real Chromium browser
```

Add comment interactions to a new page object and orchestrate each feature in
`workflows.py`. Keep selectors in page objects and browser/session code in
`browser.py`. Scheduling and commenting are not implemented yet.

The supplied div is located through `[aria-label="Start a post"]`; an accessible
button with the same name is also supported. Generated classes and component
UUIDs are intentionally unused. Locators currently target the English UI.
Nested button/div variants are treated as one action so they do not cause a
strict-mode error when both match.
Composer detection requires an editable field in a visible accessible dialog,
including native HTML `dialog` elements;
update `pages/composer.py` if LinkedIn changes that structure.

`--profile-dir` is the directory for the tool's `session.json`, not your ordinary
Chrome/Edge profile.

## Checks

```powershell
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pytest -q
```

Tests serve local HTML at the feed URL through Playwright routing. They cover
both trigger variants, hidden responsive copies, delayed sign-in, login-only
behavior, unavailable sessions, composer verification, and absence of publishing.
Session tests launch independent browser processes to verify cookie/local-storage
reuse, session-cookie persistence, expiry, server revocation, and corrupt-state
handling. Image-post tests cover native dialogs, caption paragraphs, file upload,
draft preservation, confirmed publishing, uncertain outcomes, and duplicate
prevention. No live LinkedIn credentials are used by tests.
They do not establish that a real LinkedIn account is authenticated or that its
current composer markup matches the readiness check.

Playwright references: [installation](https://playwright.dev/python/docs/library),
[locators](https://playwright.dev/python/docs/locators), and
[authentication-state reuse](https://playwright.dev/python/docs/auth).
