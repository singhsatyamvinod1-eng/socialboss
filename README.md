# Socialboss

A local dashboard for writing, organizing, and scheduling social posts. The interface and server are JavaScript. LinkedIn browser automation remains a separate Python package.

## Start

Double-click **Start-Socialboss.bat** in this folder, then open **http://127.0.0.1:4310**. The launcher opens your browser automatically. Node.js 22 or newer is required; the launcher also detects the bundled runtime already installed on this computer. No npm installation or frontend build is required.

Open the dashboard with **Start-Socialboss.bat**. There is no launcher unlock or expiring dashboard login. On Windows, saved social sign-ins remain encrypted with Windows Data Protection under the Windows user that runs Socialboss. Posts, media and reports are local files, so a copy of the project folder can still include that data.

Socialboss starts in **Offline mode** unless you have previously changed it in **Accounts**. You can work on drafts and schedules, view saved comments and analytics, and use **Feed replies → Draft a reply offline** with the installed Gemma model and Ollama running. Publishing and live account actions require internet. Queued and overdue posts become eligible to publish when you choose **Go online**.

The Vercel dashboard build is in `deployment/vercel`. Run `node deployment/vercel/build.mjs` before deploying that directory, using Vercel's `deploy --prebuilt --prod` command. It publishes the interface assets and connects to the worker at `http://127.0.0.1:4310` when opened on the worker PC. Set the exact HTTPS deployment origin as `dashboardUrl` in `.socialboss-hosting.json`, then restart Socialboss. Open **Start-Socialboss.bat**, choose **Connect this PC** in the hosted dashboard, and allow the browser’s local connection permission. No unlock link is required. Posts, uploads, account sessions and Gemma stay on the worker PC.

Keep the server running for scheduled posts. Closing the browser tab is fine; stopping the server or shutting down the computer pauses publishing. Overdue scheduled posts run when the server starts again. Ctrl+C in the launcher window stops it. Starting the launcher twice opens the existing dashboard, without starting a second publisher.

The existing **Start-LinkedIn.bat** remains available for the original command-line workflow. **Start-Instagram.bat** opens Instagram, restores its saved session, and waits for sign-in if needed.

## Available now

- Overview with counts, recent posts, and channel status.
- Neutral light and dark themes. Use the sun/moon button in the top bar; your choice is saved in this browser and synchronized across tabs. Before you choose, the dashboard follows your system appearance.
- Create and edit a caption with zero to ten PNG, JPEG, or WebP images. Images may be up to 8 MB each, 24 MB total; captions up to 3,000 characters in this version.
- Select LinkedIn, Instagram, Facebook, X, or multiple platforms. Every selection becomes an independent post sharing a group ID.
- Save drafts, choose a future date/time, or publish immediately through the LinkedIn or Instagram queue.
- Filter the library, edit/reschedule saved posts, cancel pending posts, inspect/download JSON, and view published LinkedIn posts.
- Connect or verify LinkedIn and Instagram sessions from Accounts. Sign in directly in the browser that opens; finish any two-factor check or verification there.
- Clear a saved session from Accounts after confirming the action. This removes the platform’s local cookies/site storage and leaves posts and publication history intact.

**LinkedIn and Instagram support login, session reuse, clearing, scheduled publishing, and publishing now.** Instagram photo posts require 1–10 PNG/JPEG images and a caption within 2,200 characters. The first photo's original aspect ratio is selected for the carousel; Instagram applies it to the other photos. Video/Reels/Stories are not included. Incomplete Instagram content or other image formats can still be saved as drafts. Facebook and X support preparation/storage only; scheduling those platforms saves an `awaiting_integration` record without sending content.

Instagram posts saved as `awaiting_integration` before this update remain unchanged. Open one, choose **Edit post**, add a supported photo and caption, then schedule or publish it explicitly.

## Post storage

```
socialboss/
  posts/
    YYYY-MM-DD/
      <unique-id>-linkedin/
        post.json
        caption.txt
        media/
          image-01.png
      <different-unique-id>-instagram/
        post.json
        caption.txt
        media/
          image-01.png
```

The folder date is the scheduled date in the timezone chosen by your browser. Drafts and immediate posts use the current date in that timezone. Rescheduling to a different day moves the entire post folder. A post has its own UUID; `groupId` links the copies created together. Editing a platform copy does not change the others.

`post.json` is the source of truth. It contains platform, caption text, delivery mode, timezone, UTC schedule, status, relative image paths, timestamps, and any publication receipt/error. `caption.txt` is a convenient readable copy. Images are copied into each platform folder. Cancelling preserves files; removed image attachments may remain on disk but are excluded from the active manifest.

The already-published welcome post is imported into the dated library on first startup. The original `posts/welcome` assets and legacy `posts/post.json` remain intact. Importing never republishes it.

## Sessions and publishing

LinkedIn continues to use `%LOCALAPPDATA%\LinkedInAutomation\sessions\default\session.json`. Instagram uses `%LOCALAPPDATA%\Socialboss\sessions\instagram\default\session.json`. Each file contains Playwright cookies and site storage, without passwords. The dashboard reads only enough metadata to report whether the platform's unexpired authentication cookie is saved; a service can still revoke it early. Verify/reconnect opens the login browser and checks that the saved login still works. Future integrations have independent session directories defined in `dashboard/lib/platforms.js`.

Instagram saves only after its authentication cookie and signed-in navigation are present; login forms and verification/challenge pages are not treated as success. A failed or incomplete Instagram login preserves the previous checkpoint. For an optional one-time terminal login, run `python -m linkedin_automation login --platform instagram --browser chrome --prompt-credentials` from the Python package with its venv activated. Both prompts hide input. Credentials stay in memory for this attempt; they are not CLI arguments, project settings, or session-file fields. The normal dashboard flow asks you to sign in directly on Instagram.

Cookie values and passwords are not exposed through the HTTP API. The service binds to `127.0.0.1`, checks host/origin and a per-run mutation token, and serves only public assets and the selected post media. Keep session files private and out of source control.

On Windows, a packaged editor can redirect LocalAppData to its package cache. If Instagram's ordinary desktop-launcher location is empty, reconnect recovers a single saved Socialboss Instagram session from the previous editor cache, moves it to the normal location, and verifies it. A non-secret migration marker prevents that fallback from restoring an old session after you clear it. Custom profiles are not migrated.

**Clear saved session** deletes only that platform’s `session.json` and leftover `.session-*.tmp` authentication files. It does not delete the session directory, publication receipts, posts, media, or other platforms’ sessions. It clears Socialboss’s local login, without signing other browsers out of the social service. Expired and unreadable saved sessions can also be cleared. The action is disabled during a dashboard login or publication job; finish any separately launched legacy browser runner before clearing its session.

After clearing, Accounts shows **Not connected** and **Connect account**. Queued and scheduled posts wait for a valid saved session, including after a restart; overdue posts resume once you reconnect. Until a running older server is restarted to load this feature, the control is visibly disabled with a restart hint.

The scheduler processes one LinkedIn or Instagram post at a time, every five seconds, when that platform has an unexpired session cookie saved. It saves `publishing` before invoking Python and records the result afterwards. Each platform has separate publication receipts, so the same content can be posted once to each. Within a platform, identical previously published text/images reuse the existing receipt rather than submitting again.

After publication, the platform URL is saved in that post's `post.json` as **`postUrl`**, alongside `status` and `publishedAt`. LinkedIn captures its **View post** link. Instagram first checks its success screen, then searches the signed-in account's profile for a unique post matching the full caption and a fresh publication time. Profile-style links are normalized to `https://www.instagram.com/p/<code>/`. The URL is also saved as `post_url` in the platform's publication receipt.

Instagram publishing selects **New post**, uploads the photos, advances through Crop/Edit, verifies the full caption, and reserves a receipt before clicking **Share** once. It marks success only after Instagram shows **Your post has been shared.** If a permalink cannot be uniquely verified, the successful receipt remains and a warning is logged; it never guesses a link or republishes to obtain one. A pending receipt is retained if publication itself is uncertain, preventing an automatic second submission.

A failed attempt before submission can be edited and queued again. If a submission or interrupted run cannot be confirmed, its status is `needs_attention`; it is never retried automatically. Check the relevant social account first. This version has no in-dashboard retry for uncertain submissions. The existing Python receipt must be reviewed manually before any intentional repeat.

## Code layout

```
dashboard/
  server.js                 HTTP routes, startup, single-worker lock, legacy import
  lib/
    platforms.js            Platform capabilities and session locations
    store.js                Validation, date folders, JSON persistence, post states
    automation.js           Python bridge, session metadata, queue scheduler
  public/
    index.html              Dashboard, composer, account and post dialogs
    styles.css              Responsive interface
    app.js                  Client state, API requests, uploads and preview
  tests/
    dashboard.test.js       Filesystem, scheduler, and HTTP tests
    test_ui.py              Real-browser UI tests against a fake publisher
    ui-server.js            Isolated fixture used only by UI tests
linkedin-automation/        Reusable Playwright Python package
```

To add another platform, implement its browser adapter/login workflow, give it an independent session store, dispatch it from `Automation`, then enable that platform’s capabilities. `login` and `publishing` are separate capabilities; `authCookie` defines the platform's cookie metadata check. Do not enable the publishing flag before its adapter exists. Instagram's page adapter is `linkedin-automation/src/linkedin_automation/pages/instagram.py`; it reuses the existing browser/session infrastructure. The package and its original CLI name remain compatible with the LinkedIn launcher. Add comments and other future workflows to the relevant platform adapter rather than coupling them to the UI or file store.

## Development and checks

From `dashboard`, run `node server.js`. Optional environment variables are `SOCIALBOSS_PORT`, `SOCIALBOSS_ROOT`, and `SOCIALBOSS_PYTHON`. They are intended for local development; do not point two workers at the same posts directory. `.socialboss-server.json` prevents multiple live workers and recovers a stale process lock at startup.

From the project root:

```powershell
node --test dashboard/tests/dashboard.test.js
.\linkedin-automation\.venv\Scripts\python.exe -m pytest -q linkedin-automation/tests
.\linkedin-automation\.venv\Scripts\python.exe dashboard/tests/test_ui.py
```

The UI test starts a separate server with a fake publisher and temporary post storage. It never touches real sessions or publishes to social accounts. UI screenshots default to `dashboard/test-artifacts` or a directory passed as the first argument. Node tests verify per-platform storage, dates/timezones, rescheduling, duplicate claims, cancellation, restart recovery, and HTTP access boundaries. Session tests use isolated temporary files to verify deletion scope, browser-job locking, request confirmation, and queue behavior while disconnected.

### X account login

Use Accounts → X → Connect account, or double-click `Start-X.bat`. Sign in directly in the Chrome window and complete any verification. Socialboss saves cookies and site storage only after the authenticated X home page is verified. Reconnect reuses the session until X expires or revokes it. Passwords are not stored.

X sessions are isolated under `%USERPROFILE%\AppData\Local\Socialboss\sessions\x\default`. Use X → Clear saved session to remove the local saved login without touching other accounts or posts. X publishing is available; see the X publishing section below. Restart the dashboard after installing this update to enable the account controls.

X also supports Accounts → X → Paste cookies. Paste a JSON cookie export (array or storage-state cookies object) or a Cookie header containing auth_token. Only x.com cookies are accepted; expired or malformed imports leave the previous session intact. The import replaces X local session storage, and does not verify server acceptance until Verify / reconnect is used. Clear saved session removes imported cookies as well.

### X publishing

Choose X in the post composer for Publish now or scheduling. Supports text and up to four PNG/JPEG photos under 5 MB each. The local caption limit is 280 UTF-16 units; X may apply different weighting to links and Unicode, so its enabled Post button is also checked. Saved X sessions are reused. The confirmation permalink is saved as postUrl and linked from the platform badge. Unconfirmed submissions require attention and are never automatically retried.

### Facebook login

Choose Accounts → Facebook → Connect account, or launch Start-Facebook.bat. Sign in and complete verification in the browser. Only a verified Facebook session is saved, separately under `%USERPROFILE%\AppData\Local\Socialboss\sessions\facebook\default`. Verify / reconnect reuses it; Clear saved session removes the local cookies without affecting other accounts or posts. Facebook profile posting is available; complete any Facebook audience prompts before scheduling.

### Facebook publishing

Choose Facebook to publish now or schedule a profile post, with text and up to ten PNG/JPEG photos. Uses the current Facebook profile and its configured audience; Page switching, Reels and Stories are not included. Confirmation links are saved as postUrl and open from the Facebook badge. If Facebook does not confirm a permalink after submission, the post is marked for attention and is not automatically retried.

### Comments, likes and replies

On a published post, choose **Comments**, then **Sync comments**. Facebook, Instagram, LinkedIn and X use their saved sessions to load the published post. The panel shows the last sync time, loaded comments, Like post, comment Like/Reply actions, and a text comment form. X comments are replies to the original post. Sync is manual; only comments loaded by the platform are included, so hidden, filtered and older replies may be absent.

Snapshots are stored in the post's own dated folder as `engagement.json`. Engagement receipts live in `engagement-actions/`. The server reserves one browser job at a time. Repeating an identical confirmed or uncertain action does not send it again; ambiguous or missing comments require another sync. A failed sync preserves the last good snapshot. Cookies remain in account storage and are never sent to the dashboard.

After this backend update, restart Socialboss to enable the new endpoints. Tests use fixture comments; live checks load posts and prepare/clear editors without publishing comments or likes.

### Instagram feed replies with Ollama

Open **Feed replies** in the dashboard and enter **Hashtags to browse**, for example `#dance, #photography`. At least one hashtag is required (up to 30 unique tags). Spaces, commas and joined tags such as `#NBFC#IDSSPL` are accepted; duplicates are removed. Targets are saved on this computer and with each run. Batches rotate through the list across runs, so a long list is not limited to the first few tags. It uses the connected Instagram session to browse only those hashtag search results, open up to 1–10 posts total (default 3, shared between tags), select the first unique loaded comment classified as English, and generate one short reply with your local **gemma3:4b** model. Gemma receives the caption, comment, and a capture of the displayed post photo through Ollama's vision input. For video posts it receives one still frame, without audio or motion. Only the displayed carousel slide is captured. If media is unavailable, it uses caption/comment context and the dashboard labels this fallback. Image captures are passed to the local model and removed with the temporary browser result; they are not stored in run history or receipts. “Top” means Instagram's displayed order, not a claim about the most liked comment. Posts without loaded comments are skipped.

Keep Ollama running with `gemma3:4b` installed (`ollama pull gemma3:4b`). **Check model** verifies the local service at `http://127.0.0.1:11434`. **Preview replies** browses your chosen hashtags and generates drafts without posting. **Scroll & reply** runs a fresh hashtag scan and sends the generated replies automatically. Replies aim to earn interest in your profile by responding to the actual comment and contributing a relevant observation or question. **About your page** supplies the name/handle, real offerings and reason to visit; Gemma can add a gentle profile invitation when that context fits the conversation. With no description, it contributes to the discussion without inventing page content or services. The style field controls tone. **Save settings** remembers hashtags, tone and page description on this computer without starting a browser task; starting a run also saves them. This goal does not guarantee profile visits. **Stop** stops after the current operation; an already submitted reply cannot be recalled.

Hashtag scope is enforced before language checks/generation and again on the reopened post immediately before sending. The rendered caption must contain at least one selected hashtag as an exact, case-insensitive match; `#dance` does not match `#dancer` or `#dance_moves`. Hashtags in comments do not qualify a post. Unrelated search results, missing captions, empty tag selections, and redirects outside the selected hashtag search are skipped or stopped. There is no fallback to the home feed or general Explore results.

Feed replies are **English-only**. The backend checks up to ten unique loaded comments in Instagram's displayed order and selects the first clearly English comment. Non-English text, Hindi in Latin letters (Hinglish), mixed-language, emoji-only and uncertain comments are skipped in both preview and send modes. Latin-script comments are classified by the local model; missing or unreadable classifications never authorize a reply. Generated replies are instructed to stay in English, regardless of the caption's language. Manual comment forms remain available for your own text.

Runs are bounded and started manually. They do not continue on a timer or after a restart. The last run and reply reservations are saved separately in `feed-replies/`. Confirmed and uncertain replies to the same comment are skipped on later runs, even if the model would produce different text. Reply targeting is rechecked against Instagram before submission. An unconfirmed send stops the batch and requires checking Instagram. Frontend changes appear on refresh; the supervisor reloads backend changes after active work finishes.

Checks: `node --test dashboard/tests/*.test.js`, `.\linkedin-automation\.venv\Scripts\python.exe -m pytest -q linkedin-automation/tests`, and `.\linkedin-automation\.venv\Scripts\python.exe dashboard/tests/test_feed_ui.py`. Tests use local fixtures; no real replies are submitted.

### Socialboss comment history

**Comment history** tracks Instagram comments and replies sent by Socialboss, including automatic hashtag replies and comments submitted through the post panel. Preview drafts are excluded. Existing automatic-reply receipts are imported once; uncertain submissions remain under review until a check locates an exact owned comment. Future replies save the Instagram comment ID, author, timestamp, parent comment, post URL, text, hashtags and model when available.

Opening or returning to the visible dashboard starts one daily read-only check after **6:00 AM Asia/Kolkata (India time)**. This works from any dashboard page. The daily claim is saved on disk, so multiple tabs, refreshes and restarts do not start duplicate checks. If a browser job is busy or Instagram is disconnected, the check waits for a later visible refresh. Failed or interrupted checks can be run again with **Check now**. Socialboss needs its server running and an accepted saved Instagram session; it does not run a check while the dashboard is closed or the computer is off.

The page shows comment likes, received replies, the last check, and changes since previous measurements. A first check establishes the baseline. Counts are scoped to the recorded comment, never the post's like count. Instagram may expose only part of a thread; unreadable likes stay unknown (—), and loaded reply counts are labeled as partial. Replies to an Instagram reply are flattened into the parent thread, so the page reports loaded replies mentioning your account in that thread. Failed or missing-comment checks preserve the last good measurements rather than marking likes as zero or assuming a comment was deleted.

**Delete comment** opens a confirmation containing the selected text. Socialboss re-verifies the signed-in account, exact native comment ID and text before opening that comment's own Delete control. Deletion happens only after confirmation. Unconfirmed deletions require checking Instagram and are not automatically repeated. Deleting retains the local text, identity, metrics and deletion event, and does not allow the original feed action to be sent again.

Data lives in `comment-history/entries/`, dated measurements in `comment-history/samples/`, and deletion audit events in `comment-history/events/`. `state.json` stores the daily check claim and status. Each measurement has a unique ID, stable tracked-comment ID, check timestamp, counts, loaded replies and completeness information. **Export history** downloads a versioned JSON dataset containing the history, measurements and events for later analytics. Tests use fixture accounts and never submit or delete real comments; live verification reads recorded comments and can prepare/cancel the Delete menu.

### Automatic backend updates (launcher)

Start-Socialboss.bat now runs a supervisor. Changes to dashboard/server.js or dashboard/lib/*.js trigger a graceful reload: new writes pause, active login/post/comment work finishes, storage writes complete, and a fresh worker starts. No PID lookup or Task Manager is needed after this launcher is activated. Frontend changes appear on refresh; Python modules load on each new job. Keep the launcher window open. To stop it, press Ctrl+C. For the one-time transition from the old server, close its existing server window and run Start-Socialboss.bat once.


## Outlook account

Accounts includes an Outlook card with Microsoft sign-in, the verified account address, verification, reconnection and local disconnection. Outlook is an email account and is excluded from the social-post composer.

1. Register Socialboss in [Microsoft Entra app registrations](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade). Choose supported account types; use organizational and personal Microsoft accounts for both Outlook.com and Microsoft 365.
2. In Authentication, add **Mobile and desktop applications** with redirect URI **http://localhost**, enable public client flows, and add the delegated Microsoft Graph **User.Read** permission.
3. Choose **Accounts → Outlook → Set up Outlook**, enter the Application (client) ID and directory, and save. Use `common` for both personal/work accounts, `consumers` for personal, `organizations` for work, or a Directory (tenant) ID for one tenant. Choose **Connect account** to complete Microsoft sign-in in your default browser.

The connection requests basic profile access (`User.Read`) and `offline_access` to maintain sign-in. It verifies the signed-in Microsoft account through Graph `/me`; mailbox reading or sending is not included. OAuth state, PKCE and an expiring, single-use callback protect sign-in. **Verify connection** refreshes expired tokens, including rotated refresh tokens. Revoked access is marked for reconnection; incomplete or denied sign-in preserves the previous connection.

App setup and OAuth tokens are stored in `.outlook/` inside this workspace, excluded from version control and all dashboard HTTP routes. No client secret is required for this public desktop app flow. **Disconnect** removes the local token file and keeps app setup, emails and other account sessions; remove the app from Microsoft account permissions if you also want to revoke its grant.

Setup follows [Microsoft's desktop app registration guide](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration) and [authorization code flow with PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow).
