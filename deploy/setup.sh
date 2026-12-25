#!/usr/bin/env bash
#
# One-time setup for automatic deployments. Run it on your own computer, from the repository.
#
# It creates a new SSH key that can only start a deployment, sets up the server, and stores the
# key in the GitHub repository's secrets. The private key is never shown, and the local copy is
# deleted at the end. Run it again to replace the key.
#
# Needs: ssh access to the server with sudo, and the GitHub CLI (gh) signed in.
#
# Usage: deploy/setup.sh [ssh host]

set -euo pipefail

readonly SSH_HOST=${1:-discord-bots}
readonly DEPLOY_USER=moviebot-deploy

here=$(cd "$(dirname "$0")" && pwd)
cd "$here/.."

gh auth status >/dev/null
repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

ssh-keygen -q -t ed25519 -N "" -C github-deploy -f "$tmp/key"

echo "1/4 Setting up $SSH_HOST. It asks for your password there."
# -T keeps terminal control characters out of the captured output
remote_dir=$(ssh -T "$SSH_HOST" mktemp -d)
scp -q "$here/deploy-moviebot.sh" "$here/setup-server.sh" "$SSH_HOST:$remote_dir/"
ssh -t "$SSH_HOST" "sudo bash $remote_dir/setup-server.sh '$(cat "$tmp/key.pub")'; status=\$?; rm -rf $remote_dir; exit \$status"

echo "2/4 Testing the new key"
address=$(ssh -G "$SSH_HOST" | awk '$1 == "hostname" {print $2}')
deploy_ssh() {
    ssh -T -i "$tmp/key" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes \
        "$DEPLOY_USER@$address" "$@"
}
deploy_ssh check
if deploy_ssh id >/dev/null 2>&1; then
    echo "The key can run other commands. Stopping before it is stored in GitHub." >&2
    exit 1
fi

echo "3/4 Reading the server's Tailscale address and host key"
tailscale_ip=$(ssh -T "$SSH_HOST" tailscale ip -4)
host_key=$(ssh -T "$SSH_HOST" cat /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $1, $2}')

echo "4/4 Storing the secrets in $repo"
gh secret set DEPLOY_SSH_KEY --repo "$repo" <"$tmp/key"
gh secret set DEPLOY_HOST --repo "$repo" --body "$tailscale_ip"
gh secret set DEPLOY_KNOWN_HOSTS --repo "$repo" --body "$tailscale_ip $host_key"

echo "Done. Re-run the \"Check server access\" job in the pull request to test it from GitHub."
