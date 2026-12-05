# Socialboss source setup

This package contains the complete Socialboss application: dashboard, local server, Python browser automation, tests, artwork, launchers, and Vercel deployment configuration. Saved social sessions, posts, reports, local access settings, dependencies, and test output are not included.

## Requirements

- Windows with Node.js 22 or newer and Python 3.11 or newer.
- Google Chrome for the interactive social account sign-in workflows.
- Internet for social sign-in, publishing, and live metrics.
- Optional: Ollama with `gemma3:4b` for generated Instagram replies and the personal AI assistant.
- Optional: a free-tier Gemini API key for automatic cloud assistance. Local Ollama remains the fallback; no paid model or search tool is automatically enabled.

## Run locally

The assistant's **AI settings** popup accepts a Gemini key privately. Create it in [Google AI Studio](https://aistudio.google.com/apikey), choose a Free-tier project and leave billing disabled. After reviewing the data-use consent, save and test the key. Socialboss chooses Gemini when available and local AI while offline or during quota/outage cooldowns. Google controls free-tier limits and key validity; unlimited access or no expiry cannot be guaranteed. Keys are Windows-encrypted under `.assistant/provider.key` and excluded from source exports and content backups. Keep Ollama running for fallback and scheduled feed replies. Brand memory and curated workflow guidance personalize answers; this does not fine-tune the underlying models.

From the extracted project folder in PowerShell:

```powershell
py -3 -m venv linkedin-automation/.venv
.\linkedin-automation\.venv\Scripts\python.exe -m pip install -e "./linkedin-automation[dev]"
.\linkedin-automation\.venv\Scripts\python.exe -m playwright install chromium
.\Start-Socialboss.bat
```

Open http://127.0.0.1:4310. The dashboard uses native JavaScript and Node built-ins; no frontend dependency installation is needed. Connect the intended social accounts through **Accounts**. A fresh installation starts offline; turn off offline mode in Accounts when ready for live actions.

This version is configured for IDSSPL's social profiles. Review the account targets in `dashboard/lib/automation.js` and the Python adapters before adapting it for another organization. A saved session does not guarantee that a platform still accepts the login.

## What is included

- **Overview:** activity summary, regular recent posts, upcoming content, channel status, and attention notices.
- **Posts:** regular posts only, with drafts, scheduling, supported image/video uploads, filters, pagination, details, and local record deletion.
- **Meta stories:** separate Facebook and Instagram story creation, scheduling, and history.
- **Feed replies:** Instagram hashtag selection, engagement thresholds, reply previews, manual sending, and configurable automatic runs using local Ollama. Choose 1–10 successful replies per cycle and a wait of 1–1,440 minutes after each completed cycle (default 3 replies / 20 minutes). Confirmed progress survives restarts. Stopped cycles can resume; uncertain submissions remain reserved for review to prevent duplicates.
- **Comment history:** saved replies, measurement checks, and confirmed Instagram comment deletion.
- **Analytics:** available impressions, clicks, likes, comments, engagement rate, and reach; date filters, live collection, CSV import, and exports. Unavailable measurements remain unknown rather than zero.
- **Accounts:** social sign-in/session management, Outlook profile connection, offline mode, and private phone access settings.
- A responsive dark interface with animated brand artwork and reduced-motion support.
- Activity dates, times, and timezone labels on tasks, post/story records, comment history, analytics measurements, and account results. Older reply items without their own timestamp display the run's start time explicitly.

Platform browser layouts and account permissions affect automation. A failed or uncertain submission must be reviewed before retrying to avoid duplicate posts. Deleting a post record from Socialboss does not imply deleting the published post from the social platform; read the confirmation shown for the action.

## Architecture

### Planning and assistance

- **Calendar** groups saved posts and Meta stories by day, with status and content filters. Select a day to review its items or plan new content.
- **Needs attention** on Overview brings failed posts, missed schedules, interrupted replies and expired logins together with a clear next step.
- **Socialboss AI** automatically uses available Gemini models or local Ollama with IDSSPL brand memory, configured profile details and a small sample of saved account posts to prepare captions, story plans, schedules and replies to saved comments. Review proposals in the existing editor before sending. Save up to 12 reusable prompts; the assistant receives only the last six conversation messages (3,000 characters each, 12,000 total). Brand memory and saved prompts stay in `.assistant/`, are included in content backups and are excluded from source control. Saved analytics summaries keep missing measurements separate from zero. Personalization uses context, not model fine-tuning; chat cannot publish, delete, connect accounts or access the computer freely.
- **Replies & schedule** lets you choose successful replies per cycle, minutes between cycles, a daily automatic-reply limit and optional quiet hours. Progress survives restarts. Unconfirmed submissions pause for review; retries use increasing delays.
- Scheduled times include an explicit time zone. Invalid or repeated daylight-saving times require a different time. By default, a schedule more than 30 minutes late waits for review; publishing late is an explicit per-post option.
- MP4 files are checked for readable metadata, compatible codecs and the applicable media limits before scheduling or publishing. Platform processing may still reject damaged media.
- **Accounts → Backup & restore** exports content and settings without saved login credentials or local access keys. Restore requires offline mode, idle tasks and automatic schedules off. Preview comes before confirmation; existing data is never overwritten. Restored pending posts become drafts.

```text
dashboard/public/             Browser interface and brand assets
dashboard/server.js           Local HTTP API and worker coordination
dashboard/launcher.js         Startup and safe worker reloads
dashboard/lib/                Storage, scheduling, analytics, sessions, replies
dashboard/tests/              Node tests and isolated browser tests
linkedin-automation/src/      Python / Playwright platform adapters
linkedin-automation/tests/    Python fixture tests
deployment/vercel/            Static dashboard deployment
Start-*.bat                   Windows launchers
scripts/package-source.mjs    Repeatable source export
```

The worker stores posts/media, analytics, and comment history on this PC. On Windows, saved login material uses Windows user protection. Do not upload runtime folders or social-session files to GitHub. Keep the worker PC on, connected, and awake for scheduled activity. Vercel hosts the interface; it does not run the PC's Python browser automation or local AI model.

## Push to GitHub

Create an empty private repository in your GitHub account, then run these commands from the extracted source folder. Replace the example URL with your repository URL:

```powershell
git init -b main
git add .
git commit -m "Add Socialboss application"
git remote add origin https://github.com/YOUR-ACCOUNT/socialboss.git
git push -u origin main
```

Use your normal GitHub authentication. The supplied `.gitignore` excludes runtime data, login files, generated deployment output, virtual environments, and exports. Do not force-push over an existing repository.

## Deploy the dashboard to Vercel

```powershell
npm install -g vercel
vercel login
node deployment/vercel/build.mjs
cd deployment/vercel
vercel link
vercel deploy --prebuilt --prod
```

The account-specific Vercel project link is deliberately excluded from the source export; `vercel link` associates your checkout with your own project. Create `.socialboss-hosting.json` in the project root with your exact production origin:

```json
{"dashboardUrl":"https://YOUR-PROJECT.vercel.app"}
```

Restart the launcher, open the Vercel dashboard on the worker PC, and allow its local connection request. For phone access from elsewhere, configure a private reachable worker address through the phone-access setup; a phone cannot reach the PC through `127.0.0.1`. Do not remove access controls to expose the worker publicly.

The deployment command above uploads the prepared static build. Pushing to GitHub alone does not configure automatic deployment. Configure a separate CI build/deploy workflow if desired, keeping Vercel credentials in GitHub secrets.

## Daily posting on the IDSSPL Ubuntu server

The server can take one prepared caption and image per day from `/home/idsspl/.local/share/Socialboss/daily`. Unzip the content there so each post has its own numbered folder:

```text
daily/
  001/
    caption.txt
    photo.png
    x.txt                 # optional shorter caption for X
  002/
    caption.txt
    photo.jpg
```

Use exactly one PNG or JPEG image smaller than 5 MB per folder. `caption.txt` is required. Optional `instagram.txt`, `facebook.txt`, `linkedin.txt`, and `x.txt` override the shared caption for that platform. Captions are limited to 2,200 characters for Instagram, 3,000 for Facebook and LinkedIn, and 280 for X. Folder names sort in posting order. Test the content with `node scripts/daily-posts.mjs --check` before enabling the timer.

The `deployment/systemd/socialboss-daily.timer` unit runs at 10:00 India time and checks again every 15 minutes until 20:00. It queues one unused folder per day only after all four social accounts have saved sign-ins and the dashboard scheduler is running. Queuing is tracked in `/home/idsspl/.local/state/Socialboss/daily-posts.json` to prevent duplicates across restarts. Check the dashboard's Posts page for the actual publication result; a queued post may fail if a platform changes or a session expires. The image and captions must be provided by the owner; this job does not invent content.

Use `scripts/connect-account.sh instagram|facebook|linkedin|x` from an interactive Ubuntu desktop or X11-forwarded SSH session to sign in privately. The server's background dashboard has no display for interactive sign-in. Check the correct company Page or profile in each browser window. Never commit session files or passwords to GitHub.

## Checks

These use local fixtures and do not send real social posts:

```powershell
node --test dashboard/tests/*.test.js
.\linkedin-automation\.venv\Scripts\python.exe -m pytest -q linkedin-automation/tests
.\linkedin-automation\.venv\Scripts\python.exe dashboard/tests/test_ui.py
.\linkedin-automation\.venv\Scripts\python.exe dashboard/tests/test_story_ui.py
.\linkedin-automation\.venv\Scripts\python.exe dashboard/tests/test_layout_ui.py
```

## Artwork

The orange mascot illustration was generated and edited with the built-in ImageGen tool. Its prompts and asset information are in `dashboard/public/socialboss-art-prompts.json`. Native output is 1672 × 941; the transparent version is `socialboss-brand-cutout.png`. The SVG logo animation supports reduced motion. No third-party font file is bundled.
