#!/bin/sh
set -eu

platform=${1:-}
case "$platform" in
  instagram|facebook|linkedin|x) ;;
  *) printf 'Usage: %s instagram|facebook|linkedin|x\n' "$0" >&2; exit 2 ;;
esac
if [ -z "${DISPLAY:-}" ]; then
  printf 'Open an SSH session with X11 forwarding or use the Ubuntu desktop, then try again.\n' >&2
  exit 1
fi

case "$platform" in
  linkedin)
    profile="$HOME/.local/state/LinkedInAutomation/sessions/default"
    set -- --linkedin-company-url https://www.linkedin.com/company/112565186/admin/dashboard/
    ;;
  instagram)
    profile="$HOME/.local/state/Socialboss/sessions/instagram/default"
    set --
    ;;
  facebook)
    profile="$HOME/.local/state/Socialboss/sessions/facebook/default"
    set -- --facebook-page-url https://www.facebook.com/IDSSPLTechnology/
    ;;
  x)
    profile="$HOME/.local/state/Socialboss/sessions/x/default"
    set -- --x-expected-handle Idsspl_pvt
    ;;
esac

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec "$root/linkedin-automation/.venv/bin/python" -m linkedin_automation login \
  --platform "$platform" --browser chromium --profile-dir "$profile" \
  --close-on-success "$@"
