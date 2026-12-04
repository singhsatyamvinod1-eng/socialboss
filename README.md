# Socialboss source setup

This package contains the complete Socialboss application: dashboard, local server, Python browser automation, tests, artwork, launchers, and Vercel deployment configuration. Saved social sessions, posts, reports, local access settings, dependencies, and test output are not included.

## Requirements

- Windows with Node.js 22 or newer and Python 3.11 or newer.
- Google Chrome for the interactive social account sign-in workflows.
- Internet for social sign-in, publishing, and live metrics.
- Optional: Ollama with `gemma3:4b` for generated Instagram replies.

## Run locally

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
