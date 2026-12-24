#!/usr/bin/env bash
#
# Prepares the server for deployments from GitHub. Run by setup.sh, as root.
# It is safe to run again: that replaces the key and the installed deployment script.
#
# Usage: setup-server.sh "<public key>"

set -euo pipefail

readonly DEPLOY_USER=moviebot-deploy
readonly DEPLOY_COMMAND=/usr/local/sbin/deploy-moviebot
readonly PUBLIC_KEY=${1:-}

here=$(cd "$(dirname "$0")" && pwd)

if [[ $EUID -ne 0 ]]; then
    echo "Run this as root" >&2
    exit 1
fi
if [[ ! $PUBLIC_KEY =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9._@-]+)?$ ]]; then
    echo "Expected an ed25519 public key" >&2
    exit 1
fi

echo "Installing $DEPLOY_COMMAND"
install -o root -g root -m 755 "$here/deploy-moviebot.sh" "$DEPLOY_COMMAND"

echo "Creating the user $DEPLOY_USER"
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
    useradd --system --create-home --home-dir "/home/$DEPLOY_USER" --shell /bin/sh "$DEPLOY_USER"
fi
# No password can match "*", but unlike a locked account it still accepts SSH keys
usermod --password '*' "$DEPLOY_USER"

# Root owns the key file, so the user can't lift its own restrictions
home=$(getent passwd "$DEPLOY_USER" | cut -d: -f6)
install -d -o root -g root -m 755 "$home" "$home/.ssh"
cat >"$home/.ssh/authorized_keys" <<KEYS
restrict,command="case \"\$SSH_ORIGINAL_COMMAND\" in deploy|check) exec sudo -n $DEPLOY_COMMAND \"\$SSH_ORIGINAL_COMMAND\";; *) echo 'Only deploy and check are allowed' >&2; exit 1;; esac" $PUBLIC_KEY
KEYS
chown root:root "$home/.ssh/authorized_keys"
chmod 644 "$home/.ssh/authorized_keys"

echo "Allowing $DEPLOY_USER to run only that command as root"
sudoers=$(mktemp)
trap 'rm -f "$sudoers"' EXIT
echo "$DEPLOY_USER ALL=(root) NOPASSWD: $DEPLOY_COMMAND deploy, $DEPLOY_COMMAND check" >"$sudoers"
visudo -cqf "$sudoers"
install -o root -g root -m 440 "$sudoers" "/etc/sudoers.d/$DEPLOY_USER"

# The bot runs as root, so no other account needs to read its tokens
chmod 600 /opt/moviebot/.env

"$DEPLOY_COMMAND" check
