#!/usr/bin/env bash
#
# Tests the setup and deployment scripts with a stand-in bot. It creates users and changes
# system files, so run it only on a throwaway machine such as a GitHub runner.

set -euo pipefail

if [[ ${CI:-} != true || -e /opt/moviebot ]]; then
    echo "Only for a throwaway CI machine" >&2
    exit 1
fi

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)

fail() {
    echo "FAILED: $1" >&2
    exit 1
}

# Publish a new version of the stand-in bot, with the given line as its startup behaviour
publish() {
    echo "$1" >"$work/src/src/bot.js"
    git -C "$work/src" add -A
    git -C "$work/src" commit -qm "$2"
    git -C "$work/src" push -q origin HEAD:master
}

readonly GOOD='require("fs").appendFileSync("logs/combined.log", "Bot is online\n"); setInterval(() => {}, 1000);'
readonly BROKEN='throw new Error("broken version");'

git config --global user.name test
git config --global user.email test@example.com
git init -q --bare "$work/origin.git"
git init -q "$work/src"
git -C "$work/src" remote add origin "$work/origin.git"
mkdir "$work/src/src"
echo '{"name":"stand-in","version":"1.0.0"}' >"$work/src/package.json"
echo '{"name":"stand-in","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"stand-in","version":"1.0.0"}}}' >"$work/src/package-lock.json"
printf 'node_modules\nlogs\n.env\n' >"$work/src/.gitignore"
publish "$GOOD" "version 1"

chmod 755 "$work"
sudo -H git config --global --add safe.directory '*'
sudo git clone -q -b master "$work/origin.git" /opt/moviebot
sudo mkdir /opt/moviebot/logs
sudo touch /opt/moviebot/.env
sudo npm install --global --silent pm2
(cd /opt/moviebot && sudo -H pm2 start src/bot.js --name moviebot >/dev/null)
sudo systemctl start ssh

ssh-keygen -q -t ed25519 -N "" -C github-deploy -f "$work/key"
sudo bash "$here/setup-server.sh" "$(cat "$work/key.pub")"
sudo bash "$here/setup-server.sh" "$(cat "$work/key.pub")" >/dev/null || fail "setup can't run twice"

DEPLOY_SSH_KEY=$(cat "$work/key")
DEPLOY_HOST=127.0.0.1
DEPLOY_KNOWN_HOSTS="127.0.0.1 $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
export DEPLOY_SSH_KEY DEPLOY_HOST DEPLOY_KNOWN_HOSTS
remote() { bash "$here/ci-ssh.sh" "$1"; }
live() { sudo git -C /opt/moviebot log -1 --format=%s; }

echo "--- check works"
remote check

echo "--- nothing else is allowed"
for command in "" id "deploy; id" "check deploy" "sudo -n id"; do
    if remote "$command" 2>/dev/null; then fail "the key could run '$command'"; fi
done
if sudo -u moviebot-deploy sudo -n id 2>/dev/null; then fail "the user has more sudo rights"; fi
if sudo -u moviebot-deploy cat /opt/moviebot/.env 2>/dev/null; then fail "the user can read .env"; fi
if sudo -u moviebot-deploy sh -c 'echo >>~/.ssh/authorized_keys' 2>/dev/null; then fail "the user can change its key"; fi

echo "--- a good version is deployed"
publish "$GOOD // 2" "version 2"
remote deploy
[[ $(live) == "version 2" ]] || fail "version 2 isn't live"

echo "--- a broken version is rolled back"
publish "$BROKEN" "version 3"
if remote deploy; then fail "a broken version counted as deployed"; fi
[[ $(live) == "version 2" ]] || fail "version 2 wasn't restored"
remote check

echo "--- the next good version is deployed"
publish "$GOOD // 4" "version 4"
remote deploy
[[ $(live) == "version 4" ]] || fail "version 4 isn't live"

echo "All deployment tests passed"
