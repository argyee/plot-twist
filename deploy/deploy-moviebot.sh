#!/usr/bin/env bash
#
# Updates the movie bot to the latest master, and goes back to the previous version if the
# new one doesn't come online.
#
# setup-server.sh installs this as /usr/local/sbin/deploy-moviebot. GitHub can only run that
# installed copy, so changes to this file need another run of setup.sh.
#
# Usage: deploy-moviebot deploy|check

set -euo pipefail

readonly APP_DIR=/opt/moviebot
readonly APP_NAME=moviebot
readonly START_TIMEOUT=60

# The bot runs under root's PM2, and root's SSH key is used for git
export HOME=/root
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

cd "$APP_DIR"

bot_pid() {
    pm2 pid "$APP_NAME" | tail -n 1
}

is_running() {
    [[ $(bot_pid) =~ ^[1-9][0-9]*$ ]]
}

online_count() {
    cat logs/combined*.log 2>/dev/null | grep -c "Bot is online" || true
}

# The bot logs "Bot is online" once it is connected to Discord. Check that it also stays up.
wait_until_online() {
    local before=$1 deadline=$((SECONDS + START_TIMEOUT)) pid

    while ((SECONDS < deadline)); do
        sleep 2
        if (($(online_count) > before)); then
            pid=$(bot_pid)
            sleep 5
            is_running && [[ $(bot_pid) == "$pid" ]]
            return
        fi
    done

    echo "The bot didn't come online within $START_TIMEOUT seconds" >&2
    return 1
}

release() {
    local commit=$1 before
    before=$(online_count)

    # PM2 must not inherit the lock, or its daemon could hold it after this script ends
    git reset --quiet --hard "$commit" &&
        npm ci --omit=dev --no-audit --no-fund &&
        pm2 restart "$APP_NAME" 9>&- >/dev/null &&
        wait_until_online "$before"
}

case "${1:-}" in
check)
    git ls-remote --exit-code origin master >/dev/null
    is_running || {
        echo "The bot isn't running" >&2
        exit 1
    }
    echo "Ready to deploy. The bot is running $(git rev-parse --short HEAD)."
    ;;

deploy)
    exec 9>/run/lock/deploy-moviebot.lock
    flock --timeout 300 9 || {
        echo "Another deployment is still running" >&2
        exit 1
    }

    previous=$(git rev-parse HEAD)
    git fetch --quiet origin master
    target=$(git rev-parse FETCH_HEAD)

    if release "$target"; then
        echo "Deployed $(git log -1 --format='%h %s')"
        exit 0
    fi

    echo "Deploying ${target:0:7} failed, going back to ${previous:0:7}" >&2
    if release "$previous"; then
        echo "The previous version is running again" >&2
    else
        echo "The previous version didn't start either. Check the server." >&2
    fi
    exit 1
    ;;

*)
    echo "Usage: deploy-moviebot deploy|check" >&2
    exit 2
    ;;
esac
