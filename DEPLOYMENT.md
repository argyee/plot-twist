# Deployment Guide

## Pre-Deployment Checklist

- [ ] All changes tested locally
- [ ] All tests passing (`npm test`)
- [ ] Bot starts successfully (`npm start`)
- [ ] `.env` file not committed (check `.gitignore`)
- [ ] CHANGELOG.md updated
- [ ] README.md up to date

## Automatic Deployment

Every push to `master` runs the tests and then updates the server:

1. GitHub connects to the server over Tailscale, with an SSH key that can only run
   `deploy-moviebot deploy` or `deploy-moviebot check`.
2. `deploy-moviebot` gets the latest `master`, installs the dependencies and restarts the bot.
3. If the bot doesn't come online within a minute, it goes back to the previous version and the
   deployment fails.

The bot still runs as root, so anyone who can push to `master` can run code as root on the server.

### One-Time Setup

Run this on your own computer. It needs SSH access to the server with sudo, and the GitHub CLI
signed in. `discord-bots` is the server's name in your SSH config.

```bash
bash deploy/setup.sh discord-bots
```

It creates the SSH key, adds a `moviebot-deploy` user to the server, and stores the
`DEPLOY_SSH_KEY`, `DEPLOY_HOST` and `DEPLOY_KNOWN_HOSTS` secrets in GitHub. The private key is
never shown. Run it again to replace the key, or after changing `deploy/deploy-moviebot.sh`.

To test the connection without deploying, run the **Deployment checks** workflow in GitHub Actions.

### Undo the Setup

```bash
ssh -t discord-bots "sudo rm -f /etc/sudoers.d/moviebot-deploy /usr/local/sbin/deploy-moviebot; sudo userdel --remove moviebot-deploy"
```

## Manual Deployment

With the setup done:

```bash
ssh -t discord-bots "sudo deploy-moviebot deploy"
```

On a new server, clone the repository to `/opt/moviebot`, create `.env` from `.env.example` with
`NODE_ENV=production`, and start the bot as root:

```bash
cd /opt/moviebot
npm ci --omit=dev
pm2 start src/bot.js --name moviebot
pm2 save
pm2 startup systemd
```

## Verify Deployment

In production the bot logs to files, so `pm2 logs` stays empty. On the server:

```bash
sudo pm2 status
tail -n 20 /opt/moviebot/logs/combined.log
```

Look for `Bot is online` and `Slash commands registered successfully`.

Test in Discord:

- Run `/overseerr status`
- Run `/request type:movie title:<autocomplete>`
- Run `/request type:series title:<autocomplete>`
- Run `/myrequests`

## Troubleshooting

### Dependencies not installing

```bash
# Clear cache and reinstall
rm -rf node_modules package-lock.json
npm install
```

### Database errors

```bash
# Check data/ folder exists and is writable
ls -la data/
chmod 755 data/

# Check database path in logs
grep "Database path" logs/combined.log | tail -n 1
```

### Bot not starting

```bash
# Check environment variables
cat .env

# Check for errors
npm start
# or
tail -n 20 logs/error.log
```

### Commands not registering

```bash
# Commands register on bot startup
# If bot was already running, restart it
pm2 restart moviebot

# Allow 10-30 seconds for Discord to sync commands
```

## Rollback Plan

A deployment that doesn't start is rolled back automatically. To undo one that started but has a
bug, revert the commit on `master`, which deploys the previous code:

```bash
git revert <commit-hash>
git push origin master
```

## Best Practices

1. **Always test locally first** with `NODE_ENV=development`
2. **Use PM2** for process management (auto-restart on crash)
3. **Monitor logs** regularly: `tail -f logs/combined.log`
4. **Backup database** before major updates:

   ```bash
   # Copying only movies.db misses the newest data, which is still in movies.db-wal
   node -e 'require("better-sqlite3")("data/movies.db").backup("data/movies.db.backup")'
   ```

5. **Set up log rotation** to prevent disk space issues
6. **Use a service** like PM2 or systemd for auto-start on server reboot
