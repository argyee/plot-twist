# Plot Twist — Improvements & Roadmap

> **Last updated:** 2026-08-27
>
> This document is a living reference for any developer (human or AI agent) working on this project.
> Each section describes *what* to improve, *why* it matters, and *how* to implement it.

---

## Table of Contents

1. [Project Overview](#project-overview)
2. [Architecture Summary](#architecture-summary)
3. [Code Quality & Technical Debt](#code-quality--technical-debt)
4. [User Experience Improvements](#user-experience-improvements)
5. [New Feature Ideas](#new-feature-ideas)
6. [Testing & Reliability](#testing--reliability)
7. [DevOps & Infrastructure](#devops--infrastructure)
8. [Security Hardening](#security-hardening)
9. [Performance Optimisation](#performance-optimisation)
10. [Priority Matrix](#priority-matrix)

---

## Project Overview

**Plot Twist** is a Discord bot that lets users request movies and TV series on a Plex server via Overseerr. It supports:

- `/request movie` and `/request series` with autocomplete search powered by Overseerr
- Live availability badges (🟢 available, 🟠 partial, 🟡 requested) during autocomplete
- Season selection for TV series (individual, comma-separated, or all)
- Quality selection (1080p / 4K), with optional profile-mapped quality routing
- `/myrequests` — paginated view of a user's requests with cancel buttons
- `/overseerr link|unlink|status|list` — admin account linking
- DM notifications when requested media becomes available (via Overseerr polling + optional Plex webhooks)
- English and Greek localisation

**Tech stack:** Node.js · discord.js v14 · better-sqlite3 · axios · winston · Jest

---

## Architecture Summary

```
src/
├── bot.js                         # Entry point, client init, notification polling loop
├── commands/
│   ├── request.js                 # /request movie|series — main request flow
│   ├── myrequests.js              # /myrequests — paginated embed + cancel buttons
│   └── overseerr.js               # /overseerr link|unlink|status|list
├── events/
│   ├── ready.js                   # Bot online, command registration, presence
│   └── interactionCreate.js       # Routes interactions → commands/buttons/modals
├── handlers/
│   ├── autocomplete.js            # Autocomplete for title + season options
│   └── buttons/
│       ├── index.js               # Button interaction router
│       └── request.js             # Request modal submission handler
├── services/
│   ├── database.js                # SQLite: overseerr_links + pending_notifications
│   ├── overseerr.js               # All Overseerr API calls (868 lines — largest file)
│   └── plexWebhook.js             # HTTP server for Plex library.new webhooks
├── messages/
│   ├── index.js                   # Language loader (LANGUAGE env var)
│   ├── en.js                      # English message catalogue
│   └── el.js                      # Greek message catalogue
└── utils/
    ├── logger.js                  # Winston logger (dev: console, prod: file rotation)
    ├── commandRegistration.js     # Registers slash commands globally on startup
    └── mediaRequestModal.js       # Builds quality-selection modal
```

---

## Code Quality & Technical Debt

### 1. Break up `services/overseerr.js` (868 lines)

**Problem:** This single file handles search, status checking, request creation, user lookup, profile fetching, TV seasons, and connection testing. It's hard to navigate and test in isolation.

**How to fix:**
- Split into focused modules inside `services/overseerr/`:
  - `client.js` — axios instance, `isConfigured()`, `testConnection()`
  - `search.js` — `search()`, `parseMediaInfo()`
  - `movies.js` — `getMovieStatus()`, `createMovieRequest()`
  - `tv.js` — `getTvStatus()`, `getTvDetails()`, `getTvSeasons()`, `createTvRequest()`
  - `users.js` — `getAllUsers()`, `getUserByIdentifier()`, `getUserRequests()`
  - `requests.js` — `getRequestById()`, `deleteRequest()`
  - `profiles.js` — `getRequestProfiles()`, quality mapping helpers
  - `index.js` — re-exports everything for backward-compat
- Zero callers need to change if you re-export from `index.js`.

### 2. Extract shared constants / enums

**Problem:** Magic numbers (`status === 4`, `status === 5`, request status `1/2/3/4`) are scattered across `overseerr.js`, `myrequests.js`, `bot.js`, and `autocomplete.js`.

**How to fix:**
- Create `src/constants.js` (or `src/constants/mediaStatus.js`):
  ```js
  const MEDIA_STATUS = {
    UNKNOWN: 1,
    PENDING: 2,
    PROCESSING: 3,
    PARTIALLY_AVAILABLE: 4,
    AVAILABLE: 5,
  };

  const REQUEST_STATUS = {
    PENDING_APPROVAL: 1,
    APPROVED: 2,
    DECLINED: 3,
    AVAILABLE: 4,
  };
  ```
- Replace all raw numbers with these named constants.

### 3. Duplicated availability / badge logic

**Problem:** `availabilityBadge()` in `autocomplete.js` and `parseMediaInfo()` in `overseerr.js` both interpret the same status codes with slightly different logic. `seasonBadge()` is yet another copy.

**How to fix:**
- Move badge logic to a shared `src/utils/badges.js` that imports from `constants.js`.
- `autocomplete.js` and any embed builders should call the same function.

### 4. Environment config validation

**Problem:** Config is read at module load time in `overseerr.js`, `plexWebhook.js`, `database.js`, and `messages/index.js`. If a required variable is missing, the bot silently creates a `null` API client and only errors later.

**How to fix:**
- Create `src/config.js` that reads and validates *all* env vars at startup.
- Fail fast with a clear error message if `DISCORD_TOKEN`, `OVERSEERR_URL`, or `OVERSEERR_API_KEY` are missing.
- Export a frozen config object that all modules import instead of reading `process.env` directly.

### 5. Graceful shutdown

**Problem:** `bot.js` has no signal handling. On `SIGTERM`/`SIGINT` the bot disconnects abruptly — open DB handles, in-flight API calls, and the Plex webhook server are not cleaned up.

**How to fix:**
```js
async function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully…`);
  clearInterval(pollingInterval);
  plexWebhookServer?.close();
  client.destroy();
  db.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
```

### 6. Error boundary on `sendAvailabilityNotification` ✅ Done

> Done without a retry count: notifications are dropped only when Discord says that the user can't receive DMs.

**Problem:** If `client.users.fetch()` throws (e.g. user blocked DMs, user deleted account), the notification stays in the DB and is retried every 5 minutes forever.

**How to fix:**
- If the error is a `DiscordAPIError` with code `50007` (Cannot send messages to this user), remove the notification from the DB.
- Add a `retry_count` / `last_attempted_at` column to `pending_notifications` and give up after N retries.

---

## User Experience Improvements

### 7. Rich embed responses instead of plain text

**Problem:** Most bot responses are plain text strings (`content: "✅ Movie requested"`). This looks basic compared to modern Discord bots.

**How to fix:**
- Use `EmbedBuilder` for success, error, and informational responses.
- Include movie poster / backdrop thumbnails from Overseerr/TMDB data.
- Add a colour system: green for success, red for errors, yellow for warnings, accent colour for info.
- Example for request success:
  ```js
  new EmbedBuilder()
    .setColor(0x01d277)
    .setTitle('✅ Request Submitted')
    .setDescription(`**${title}** has been requested${is4k ? ' in 4K' : ''}.`)
    .setThumbnail(`https://image.tmdb.org/t/p/w200${posterPath}`)
    .setFooter({ text: "You'll be notified when it's available." })
  ```

### 8. `/help` command

**Problem:** New users have no discoverability. They need to guess commands or be told by an admin.

**How to fix:**
- Add a `/help` command that shows an embed listing all available commands, their syntax, and brief descriptions.
- Conditionally show admin commands (`/overseerr link|unlink`) only if the user has admin permissions.

### 9. Self-service account linking

**Problem:** Users can't link their own accounts — they must ask an admin to run `/overseerr link`. This is a friction point, especially for larger servers.

**How to fix — Option A: Self-link by Plex email:**
- Add `/overseerr self-link identifier:<your-plex-email>` (no admin required).
- Match against Overseerr user by email. Since the user provides their own email, there's no impersonation risk.

**How to fix — Option B: Auto-link by Discord ID:**
- If the Overseerr user has a `discordId` field set, auto-link when they first use `/request`.
- Overseerr supports Discord OAuth — users who logged in via Discord already have this field.

### 10. Request status tracking embed

**Problem:** After requesting, users only get a static "✅ Requested" message. They have no way to see if it's been approved, is downloading, or has hit an error without using `/myrequests`.

**How to fix:**
- After a successful request, send a follow-up embed that updates via webhook/poll with status transitions:
  `Pending → Approved → Downloading → Available`
- Alternatively, add a `/status <request-id>` command for on-demand checks.

### 11. Better DM notification embeds

**Problem:** The availability DM is a plain text message. It doesn't tell the user *how* to watch.

**How to fix:**
- Send an embed with:
  - Movie/series poster thumbnail
  - Title, year, media type
  - A "Watch on Plex" button (link button to `plex.tv/watch/...` or app deep-link)
  - 4K badge if applicable

### 12. Localise slash command names & descriptions with Discord's i18n

**Problem:** Command descriptions are set in one language at registration time. Greek users see English command descriptions.

**How to fix:**
- discord.js v14 supports `setNameLocalizations()` and `setDescriptionLocalizations()` on `SlashCommandBuilder`.
- Map locale keys (`el`, `en-US`) to your existing `messages/en.js` and `messages/el.js`.
- This makes Discord show native-language descriptions based on the user's Discord client language.

### 13. Confirmation prompt before submitting a request

**Problem:** Users can accidentally request the wrong title, especially on mobile where autocomplete taps are imprecise.

**How to fix:**
- After the user selects a title, show an ephemeral embed with poster, title, year, and description.
- Add "Confirm Request" and "Cancel" buttons.
- Only submit to Overseerr on confirm.

---

## New Feature Ideas

### 14. `/trending` and `/popular` commands

**Why:** Give users inspiration when they don't know what to watch. Drives engagement with the Plex server.

**How to implement:**
- Use Overseerr's `/api/v1/discover/trending` and `/api/v1/discover/popular` endpoints.
- Show a paginated embed with posters, ratings, and a "Request" button on each item.
- Filter by movies/series.

### 15. `/search <query>` command

**Why:** Currently, the only way to search is through the autocomplete on `/request`. A standalone search would let users browse without committing to a request.

**How to implement:**
- Reuse `overseerr.search()`.
- Display results as an embed with poster thumbnails, year, availability badge.
- Add a "Request" button on each result.

### 16. Server-wide request feed channel

**Why:** Let all server members see what's being requested, creating a social/discovery layer.

**How to implement:**
- Add `REQUEST_FEED_CHANNEL_ID` env var.
- After a successful request, post a public embed (non-ephemeral) to the feed channel with poster, title, requester, and quality.
- When the media becomes available, edit the embed to show "Now Available" status.

### 17. Request limits / quotas per user

**Why:** Prevent a single user from overwhelming the server's download queue.

**How to implement:**
- Add a `request_count` column or a `request_log` table in SQLite with timestamps.
- Read `MAX_REQUESTS_PER_DAY` and `MAX_REQUESTS_PER_WEEK` from env.
- Check before creating a request; return a friendly message if quota is exceeded.
- Alternatively, leverage Overseerr's built-in quota system (check 429 responses more gracefully).

### 18. Watchlist / favourites

**Why:** Users might want to save titles for later without requesting them immediately.

**How to implement:**
- New SQLite table: `watchlist (discord_user_id, tmdb_id, media_type, title, added_at)`.
- `/watchlist add`, `/watchlist remove`, `/watchlist show` commands.
- Optional: weekly digest DM of watchlisted titles that became available.

### 19. Multi-server support

**Problem:** Commands are registered globally, which works, but the bot has no per-guild configuration (e.g., different feed channels, different admin roles, different quotas).

**How to fix:**
- Add a `guild_config` table: `(guild_id, config_key, config_value)`.
- Add a `/config` admin command to set per-guild options.
- Refactor the hardcoded env-var configs to check guild-level overrides first.

---

## Testing & Reliability

### 20. Increase test coverage for untested modules

**Current gaps:**
| Module | Has tests? | Notes |
|--------|-----------|-------|
| `autocomplete.js` | ✅ | Good coverage |
| `database.js` | ✅ | Good coverage |
| `overseerr.js` (service) | ✅ | Extensive, 34KB test file |
| `plexWebhook.js` | ✅ | Good coverage |
| `mediaRequestModal.js` | ✅ | Basic coverage |
| `request.js` (command) | ❌ | **Needs tests** |
| `myrequests.js` (command) | ❌ | **Needs tests** |
| `overseerr.js` (command) | ❌ | **Needs tests** |
| `interactionCreate.js` | ❌ | **Needs tests** |
| `buttons/index.js` | ❌ | **Needs tests** |
| `buttons/request.js` | ❌ | **Needs tests** |
| `ready.js` | ❌ | **Needs tests** |
| `commandRegistration.js` | ❌ | **Needs tests** |
| `messages/index.js` | ❌ | **Needs tests** |
| `config validation` | ❌ | **Doesn't exist yet** |

**How to fix:**
- Write unit tests for each command's `execute()` function by mocking `interaction` and service dependencies.
- Test edge cases: unlinked user, Overseerr down, already-available media, already-requested media.
- Add integration tests for the interaction routing in `interactionCreate.js`.
- Target 80%+ overall coverage.

### 21. Add a linter and formatter

**Problem:** No ESLint or Prettier config. Code style is mostly consistent but enforced only by convention.

**How to fix:**
- Add ESLint with a sensible config (e.g., `eslint:recommended` + `plugin:node/recommended`).
- Add Prettier for auto-formatting.
- Add `lint` and `format` npm scripts.
- Add a lint step to the CI pipeline.
- Consider adding a pre-commit hook via Husky + lint-staged.

### 22. Add a health check endpoint

**Why:** For monitoring in production. PM2 can restart on crash, but you can't monitor Overseerr connectivity or DB health externally.

**How to implement:**
- If the Plex webhook server is enabled, add a `GET /health` endpoint returning:
  ```json
  {
    "status": "ok",
    "uptime": 12345,
    "overseerr": "connected",
    "database": "ok",
    "pendingNotifications": 3
  }
  ```
- If the webhook server is not enabled, optionally spin up a lightweight HTTP server on a configurable `HEALTH_PORT`.

---

## DevOps & Infrastructure

### 23. Dockerise the bot

**Why:** Simplifies deployment, ensures consistent environments, and makes it easy to deploy alongside Plex/Overseerr in a Docker Compose stack.

**How to implement:**
```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src/ ./src/
VOLUME /app/data
CMD ["node", "src/bot.js"]
```

Add a `docker-compose.yml`:
```yaml
services:
  plottwist:
    build: .
    env_file: .env
    volumes:
      - ./data:/app/data
    restart: unless-stopped
```

### 24. Database migrations

**Problem:** Schema changes are handled by `CREATE TABLE IF NOT EXISTS`, which can't alter existing tables. If you need to add a column, you'd have to do it manually.

**How to fix:**
- Add a `schema_version` table (or use a simple migration runner).
- Create numbered migration files in `src/migrations/`:
  ```
  001_initial_schema.js
  002_add_retry_count_to_notifications.js
  ```
- Run pending migrations on startup before initialising the app.
- Libraries like `better-sqlite3-migrations` or a simple hand-rolled runner work well.

### 25. Structured logging improvements

**Problem:** The logger is good but could be enhanced:
- Production logs go to local files — no external log aggregation.
- No request/correlation IDs for tracing a single interaction across log lines.

**How to fix:**
- Add a `correlationId` (e.g., interaction ID) to logger metadata for each interaction.
- In `interactionCreate.js`, set up a context object:
  ```js
  const log = logger.child({ interactionId: interaction.id, userId: interaction.user.id });
  ```
- For production, add an optional transport for external logging (Loki, Datadog, Seq, etc.) controlled by env vars.

---

## Security Hardening

### 26. Permission checks on admin commands ✅ Done

> Done with `setDefaultMemberPermissions()`, so other roles can be allowed in Discord's Integrations settings.

**Problem:** `/overseerr link|unlink|list` are admin-only operations, but there's no Discord permission check. Any user can link/unlink anyone.

**How to fix:**
- Add `setDefaultMemberPermissions(PermissionFlagsBits.Administrator)` on the `overseerr` command builder.
- Alternatively, check `interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)` at runtime.
- Add an `ADMIN_ROLE_ID` env var for servers that want to delegate to a non-admin role.

### 27. Rate limiting on the Plex webhook endpoint

**Problem:** The Plex webhook HTTP server has token auth, but no rate limiting. A malicious actor with the token could flood it.

**How to fix:**
- Add a simple in-memory rate limiter (e.g., max 60 requests per minute per IP).
- Return `429 Too Many Requests` when exceeded.

### 28. Input sanitisation on season parsing

**Problem:** `parseSeasonSelection()` handles invalid input gracefully, but very large comma-separated lists could cause excessive API calls (one `getTvSeasons()` call, but many validation checks).

**How to fix:**
- Cap the maximum number of seasons a user can request at once (e.g., 20).
- Return a user-friendly error if exceeded.

---

## Performance Optimisation

### 29. Cache Overseerr search results

**Problem:** Every autocomplete keystroke fires a new Overseerr API request. Users type quickly, generating many redundant calls.

**How to fix:**
- Add an in-memory cache (e.g., `Map` with TTL) for search results keyed by `{query, type}`.
- TTL of 30–60 seconds is sufficient — autocomplete data doesn't change that fast.
- Libraries like `lru-cache` work well, or a simple `Map` with `setTimeout` cleanup.

### 30. Batch notification polling

**Problem:** `processPendingNotifications()` makes one `getRequestById()` API call per pending notification, sequentially. With many pending items, this is slow and hammers Overseerr.

**How to fix:**
- Fetch all requests in a single paginated call to `/api/v1/request` with a status filter, then match locally.
- Alternatively, use `Promise.allSettled()` with a concurrency limit (e.g., 5 at a time) using a semaphore pattern.

### 31. Debounce autocomplete requests

**Problem:** Discord sends an autocomplete interaction on every keystroke. The 3-character minimum helps, but rapid typing still generates bursts.

**How to fix:**
- Discord's autocomplete has a built-in ~300ms debounce, so explicit debouncing is tricky.
- Focus on caching (see #29) and ensuring the Overseerr search endpoint is fast.
- If Overseerr is slow, consider implementing a "searching…" placeholder response while the real results load.

---

## Priority Matrix

| Priority | Item | Impact | Effort |
|----------|------|--------|--------|
| ✅ Done | #26 Permission checks on admin commands | Security | Low |
| 🔴 High | #4 Environment config validation | Reliability | Low |
| 🔴 High | #5 Graceful shutdown | Reliability | Low |
| ✅ Done | #6 Error boundary on notifications | Reliability | Low |
| 🟠 Medium | #2 Extract constants/enums | Code Quality | Low |
| 🟠 Medium | #3 Deduplicate badge logic | Code Quality | Low |
| 🟠 Medium | #7 Rich embed responses | UX | Medium |
| 🟠 Medium | #8 /help command | UX | Low |
| 🟠 Medium | #9 Self-service account linking | UX | Medium |
| 🟠 Medium | #20 Test coverage for commands | Testing | Medium |
| 🟠 Medium | #21 Add ESLint + Prettier | Code Quality | Low |
| 🟠 Medium | #23 Dockerise | DevOps | Low |
| 🟡 Low | #1 Split overseerr.js | Code Quality | Medium |
| 🟡 Low | #10 Request status tracking | UX | High |
| 🟡 Low | #11 Better DM notifications | UX | Medium |
| 🟡 Low | #12 Discord i18n for commands | UX | Low |
| 🟡 Low | #13 Confirmation before request | UX | Medium |
| 🟡 Low | #14 /trending & /popular | Feature | Medium |
| 🟡 Low | #15 /search command | Feature | Low |
| 🟡 Low | #16 Request feed channel | Feature | Medium |
| 🟡 Low | #17 Request quotas | Feature | Medium |
| 🟡 Low | #18 Watchlist | Feature | High |
| 🟡 Low | #19 Multi-server config | Feature | High |
| 🟡 Low | #22 Health check endpoint | DevOps | Low |
| 🟡 Low | #24 Database migrations | DevOps | Medium |
| 🟡 Low | #25 Structured logging improvements | DevOps | Medium |
| 🟡 Low | #27 Rate limiting webhook | Security | Low |
| 🟡 Low | #28 Season count cap | Security | Low |
| 🟡 Low | #29 Cache search results | Performance | Low |
| 🟡 Low | #30 Batch notification polling | Performance | Medium |
| 🟡 Low | #31 Debounce/cache autocomplete | Performance | Low |

---

## How to Use This Document

1. **Pick an item** from the priority matrix.
2. **Read its section** for the full context, problem description, and implementation approach.
3. **Create a branch** (e.g., `feature/rich-embeds` or `fix/admin-permissions`).
4. **Implement** following the approach described.
5. **Write/update tests** for any changed behaviour.
6. **Update this document** — mark the item as done and note any deviations.

> **For AI coding agents:** Each improvement section is self-contained. You can be given a single section number (e.g., "Implement improvement #7") and have all the context you need.
