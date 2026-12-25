#!/usr/bin/env bash
#
# Runs "deploy" or "check" on the server from GitHub Actions.
# Needs the DEPLOY_* secrets, which setup.sh creates.

set -euo pipefail

if [[ -z ${DEPLOY_SSH_KEY:-} || -z ${DEPLOY_HOST:-} || -z ${DEPLOY_KNOWN_HOSTS:-} ]]; then
    echo "::error::The DEPLOY_* secrets are missing. Run deploy/setup.sh first, see DEPLOYMENT.md."
    exit 1
fi

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" >"$tmp/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" >"$tmp/known_hosts"

ssh -T -i "$tmp/key" \
    -o IdentitiesOnly=yes \
    -o BatchMode=yes \
    -o StrictHostKeyChecking=yes \
    -o UserKnownHostsFile="$tmp/known_hosts" \
    -o ConnectTimeout=30 \
    -o ServerAliveInterval=15 \
    "moviebot-deploy@$DEPLOY_HOST" "$1"
