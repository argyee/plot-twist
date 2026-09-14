# Plot Twist — Developer Documentation

> Complete technical reference for every module, function, and data flow in the codebase.
>
> **Last updated:** 2026-08-27

---

## Table of Contents

1. [Boot Sequence](#boot-sequence)
2. [Interaction Lifecycle](#interaction-lifecycle)
3. [Module Reference](#module-reference)
   - [bot.js](#botjs--entry-point)
   - [Commands](#commands)
   - [Events](#events)
   - [Handlers](#handlers)
   - [Services](#services)
   - [Utils](#utils)
   - [Messages](#messages-i18n)
4. [Database Schema](#database-schema)
5. [Data Flow Diagrams](#data-flow-diagrams)
6. [Environment Variables](#environment-variables)
7. [Overseerr API Status Codes](#overseerr-api-status-codes)

---

## Boot Sequence

When `node src/bot.js` runs, the following happens in order:

```
1. dotenv loads .env variables
2. modules/index.js resolves language → loads en.js or el.js
3. database.js runs immediately on require():
   a. determines DB path from NODE_ENV (memory / dev / production)
   b. opens SQLite connection with WAL mode
   c. creates tables (overseerr_links, pending_notifications)
4. overseerr.js creates axios instance from env vars (or null if unconfigured)
5. Discord client is created with Guilds, GuildMessages, DirectMessages intents
6. client.login(DISCORD_TOKEN) connects to Discord gateway
7. "clientReady" event fires → ready.js handler:
   a. logs bot tag
   b. logs quality profile mapping config
   c. registers all 3 slash commands globally via Discord REST API
   d. sets bot presence to "Plex Requests"
8. bot.js post-ready:
   a. logs Plex webhook config
   b. starts Plex webhook HTTP server (if enabled)
   c. runs initial processPendingNotifications()
   d. starts 5-minute polling interval for pending notifications
9. "interactionCreate" listener is active — bot is ready for user input
```

---

## Interaction Lifecycle

Every Discord interaction (slash command, button click, autocomplete, modal submit) flows through a single entry point:

```
Discord Gateway
  → client.on("interactionCreate")
    → events/interactionCreate.js
      ├─ isAutocomplete()    → handlers/autocomplete.js
      ├─ isChatInputCommand()
      │   ├─ "request"      → commands/request.js → execute()
      │   ├─ "myrequests"   → commands/myrequests.js → execute()
      │   └─ "overseerr"    → commands/overseerr.js → execute()
      ├─ isButton()          → handlers/buttons/index.js
      │   ├─ "cancel_request_*"   → myrequests.handleCancelRequest()
      │   └─ "myrequests_page_*"  → myrequests.handlePageNavigation()
      └─ isModalSubmit()
          └─ "request_modal_*"    → handlers/buttons/request.js → handleRequestModal()
```

If any handler throws, the catch block in `interactionCreate.js` sends an ephemeral error message (if the interaction hasn't been replied to yet).

---

## Module Reference

---

### `bot.js` — Entry Point

**Location:** [`src/bot.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/bot.js)

The main entry point. Creates the Discord client, wires up event handlers, and runs the notification polling loop.

#### Constants

| Name | Value | Description |
|------|-------|-------------|
| `NOTIFICATION_POLL_INTERVAL_MS` | `300000` (5 min) | How often pending notifications are checked against Overseerr |

#### Functions

##### `sendAvailabilityNotification(item, source)`
- **Purpose:** Send a DM to a Discord user telling them their requested media is available, then remove the pending notification from the database.
- **Parameters:**
  - `item` — row from `pending_notifications` table (has `discord_user_id`, `request_id`, `title`, `media_type`, `is4k`)
  - `source` — string label for logging: `"plex-webhook"` or `"overseerr-poll"`
- **Flow:**
  1. Fetches the Discord user object via `client.users.fetch(item.discord_user_id)`
  2. Sends a DM using the `messages.overseerr.dmNotification()` template
  3. Removes the notification from the DB via `removePendingNotification(item.request_id)`
  4. Logs success

##### `processPlexWebhookAvailability(eventData)`
- **Purpose:** Called by the Plex webhook server when a `library.new` event arrives. Matches the new media against pending notifications and sends DMs.
- **Parameters:**
  - `eventData` — parsed event object from `plexWebhook.extractLibraryEventData()` (has `mediaType`, `tmdbId`, `title`)
- **Flow:**
  1. Gets all pending notifications from DB
  2. Calls `findMatchingPendingNotifications()` to find matches by TMDB ID (primary) or normalised title (fallback)
  3. Sends DM for each match
  4. Returns the count of matched notifications
- **Returns:** `number` — count of notifications sent

##### `processPendingNotifications()`
- **Purpose:** Background polling loop. Checks each pending notification against the Overseerr API to see if the media has become available.
- **Flow:**
  1. Gets all pending notifications from DB
  2. For each: calls `getRequestById()` to get current status from Overseerr
  3. If request no longer exists → removes notification (request was probably deleted)
  4. If media status is 4 (PARTIALLY_AVAILABLE) or 5 (AVAILABLE) → sends DM via `sendAvailabilityNotification()`
  5. Otherwise → skips (media still processing)
- **Error handling:** Individual failures are logged but don't stop processing other notifications.

---

### Commands

---

#### `/request` — Request Movie or Series

**Location:** [`src/commands/request.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/commands/request.js)

The primary command. Has two subcommands: `movie` and `series`.

##### Command Structure

```
/request movie title:<autocomplete> [quality:1080p|4k]
/request series title:<autocomplete> season:<autocomplete> [quality:1080p|4k]
```

- `title` — autocomplete-powered, value format is `"{type}:{tmdbId}"` (e.g. `"movie:550"`, `"tv:1396"`)
- `season` — autocomplete-powered for series only, value is `"all"` or comma-separated numbers like `"1,5,6"`
- `quality` — optional choice between `"1080p"` (default) and `"4k"`

##### Functions

###### `parseSeasonSelection(rawValue)`
- **Purpose:** Parse and validate the season option value.
- **Parameters:** `rawValue` — string from the season option (e.g. `"all"`, `"3"`, `"1,5,6"`)
- **Returns:** `{ valid: boolean, requestedSeasons?: "all" | number[], seasonNumbers?: number[] }`
- **Logic:**
  - Normalises and trims the input
  - `"all"` → `{ valid: true, requestedSeasons: "all", seasonNumbers: [] }`
  - Comma/space-separated numbers → parsed, deduplicated, sorted ascending
  - Invalid tokens (non-integer, < 1) → `{ valid: false }`

###### `formatSeasonLabel(seasonNumbers)`
- **Purpose:** Human-readable label for season numbers.
- **Examples:** `[3]` → `"Season 3"`, `[1, 5, 6]` → `"Seasons 1, 5, 6"`

###### `execute(interaction)`
- **Purpose:** Main handler for `/request movie` and `/request series`.
- **Flow:**
  1. **Config check:** If Overseerr isn't configured → reply with error, return
  2. **Link check:** If user has no `overseerr_links` row → reply "not linked", return
  3. **Parse options:** Extract subcommand, title (split into `type:tmdbId`), quality, season
  4. **Season validation** (series only):
     - Missing season → error
     - `"_"` sentinel (user clicked season before selecting a title) → error
     - Invalid format → error
  5. **Availability check:**
     - *Specific seasons:* Fetch all seasons via `getTvSeasons()`, validate each requested season exists, check if any are already available or requested
     - *Movies / all-season requests:* Fetch status via `getMovieStatus()` or `getTvStatus()`. Block if fully available or already requested. Allow if only partially available (so remaining seasons can be requested)
  6. **Submit request:** Call `createMovieRequest()` or `createTvRequest()` with the linked Overseerr user ID
  7. **On success:**
     - Resolve the title (from response, or via `getMediaTitle()` fallback)
     - Add to `pending_notifications` table for DM tracking
     - Reply with success message (different templates for single season, multiple seasons, or movie)
  8. **On failure:** Reply with error message

---

#### `/myrequests` — View Your Requests

**Location:** [`src/commands/myrequests.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/commands/myrequests.js)

Shows a paginated embed of the user's Overseerr requests with cancel buttons for pending items.

##### Constants

| Name | Value | Description |
|------|-------|-------------|
| `REQUESTS_PER_PAGE` | `5` | Items shown per page |
| `REQUEST_STATUS` | `{ PENDING_APPROVAL: 1, APPROVED: 2, DECLINED: 3, AVAILABLE: 4 }` | Overseerr request status codes |

##### Functions

###### `hydrateMissingTitles(items)`
- **Purpose:** Some Overseerr request objects don't include a title (especially older ones). This function back-fills titles by calling `getMediaTitle()`.
- **Parameters:** `items` — array of Overseerr request objects (mutated in place)
- **Logic:**
  - Skips items that already have a title (`media.title`, `media.name`, `subject`, `title`, or `mediaTitle`)
  - For items without a title: determines media type and TMDB ID, fetches title via `getMediaTitle()`
  - Uses an internal `titleCache` Map to avoid duplicate API calls for the same media

###### `formatRequestLabel(requestItem)`
- **Purpose:** Format a single request as a list item string.
- **Output format:** `"• **123** - [Movie] Inception (4K)"`
- **Logic:** Extracts media type, title (with fallback chain), TMDB ID, and 4K flag

###### `renderRequestsPage(interaction, page, notice)`
- **Purpose:** Build and send/edit the paginated embed for a given page number.
- **Parameters:**
  - `interaction` — Discord interaction (must already be deferred)
  - `page` — zero-based page index
  - `notice` — optional string to show at top of description (e.g. "Request cancelled")
- **Flow:**
  1. Check user is linked → error if not
  2. Fetch all requests via `getUserRequests()`
  3. No requests → show "no requests" message
  4. Calculate pagination (clamp page index, slice items)
  5. Hydrate missing titles for current page items
  6. Count pending/approved/available across ALL requests (for section headers)
  7. Build embed with sections: 🟡 Pending, 🔵 Approved, 🟢 Available
  8. Add description: notice + showing range + page indicator + request ID hint
  9. Add cancel buttons for pending items on current page
  10. Add pagination buttons (Previous / Page X/Y / Next) if multiple pages
  11. Send via `interaction.editReply()`

###### `execute(interaction)`
- **Purpose:** Handle `/myrequests` command.
- **Flow:** Defers reply (ephemeral), renders page 0.

###### `handlePageNavigation(interaction)`
- **Purpose:** Handle pagination button clicks (`myrequests_page_{N}`).
- **Flow:** Extracts page number from `customId`, defers update, re-renders that page.

###### `handleCancelRequest(interaction)`
- **Purpose:** Handle cancel button clicks (`cancel_request_{requestId}_{page}`).
- **Flow:**
  1. Extracts request ID and page from `customId`
  2. Defers update
  3. Calls `overseerr.deleteRequest(requestId)`
  4. On success: removes from `pending_notifications`, re-renders page with success notice
  5. On failure: shows error message

---

#### `/overseerr` — Admin Account Management

**Location:** [`src/commands/overseerr.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/commands/overseerr.js)

Admin-only command for managing Discord↔Overseerr account links.

##### Subcommands

| Subcommand | Description | Options |
|-----------|-------------|---------|
| `link` | Link a Discord user to an Overseerr account | `user` (Discord user), `identifier` (Overseerr username or Plex email) |
| `unlink` | Remove a user's Overseerr link | `user` (Discord user) |
| `status` | Test Overseerr API connectivity | — |
| `list` | List all linked accounts | — |

##### Functions

###### `execute(interaction)`
- Routes to the correct sub-handler based on `interaction.options.getSubcommand()`.
- All responses are ephemeral (deferred).
- Blocks all subcommands except `status` if Overseerr is not configured.

###### `handleLink(interaction)`
1. Gets target Discord user and identifier string
2. Calls `overseerr.getUserByIdentifier(identifier)` to find the Overseerr user (matches against `displayName`, `email`, or `plexUsername`, case-insensitive)
3. If not found → error
4. If target user already linked → error (shows existing link)
5. Saves link via `linkOverseerAccount()` (INSERT OR REPLACE)
6. Replies with success

###### `handleUnlink(interaction)`
1. Gets target Discord user
2. Checks if user has an existing link → error if not
3. Deletes link via `unlinkOverseerAccount()`
4. Replies with success

###### `handleStatus(interaction)`
1. Checks if Overseerr is configured → error if not
2. Calls `overseerr.testConnection()` (hits `/api/v1/status`)
3. Replies with version on success, error message on failure

###### `handleList(interaction)`
1. Gets all links via `getAllOverseerLinks()` (ordered by `linked_at DESC`)
2. No links → "no accounts linked" message
3. Formats as numbered list: `1. @user → **OverseerrUsername**`

---

### Events

---

#### `ready.js` — Bot Online

**Location:** [`src/events/ready.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/events/ready.js)

Fired once when the Discord client successfully connects.

**What it does:**
1. Logs `"Bot is online as {tag}"`
2. Logs quality profile mapping configuration (which profile IDs are set)
3. Registers slash commands globally via `registerCommands(client)`
4. Sets bot presence: activity = "Plex Requests", status = online

---

#### `interactionCreate.js` — Interaction Router

**Location:** [`src/events/interactionCreate.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/events/interactionCreate.js)

The central router for all Discord interactions. See [Interaction Lifecycle](#interaction-lifecycle) above for the routing diagram.

**Error handling:** Wraps everything in try/catch. If the interaction hasn't been replied to or deferred, sends an ephemeral generic error message.

---

### Handlers

---

#### `autocomplete.js` — Search Autocomplete

**Location:** [`src/handlers/autocomplete.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/handlers/autocomplete.js)

Handles autocomplete interactions for both the `title` and `season` options on `/request`.

##### Functions

###### `availabilityBadge(mediaInfo)`
- **Purpose:** Generate an emoji prefix string based on media availability status.
- **Returns:**
  - `"🟠 Partially Available · "` — status 4 or `partiallyAvailable` flag
  - `"🟢 Available · "` — status 5 or `available` flag
  - `"🟡 Requested/Processing · "` — status 2-3 or `requested`/`processing` flags
  - `""` — no status / unknown

###### `seasonBadge(season)`
- **Purpose:** Same as `availabilityBadge()` but for individual season objects from `getTvSeasons()`.
- **Returns:** Same badge strings.

###### `parseSeasonListInput(value)`
- **Purpose:** Parse a comma/space-separated list of season numbers for multi-season autocomplete suggestions.
- **Returns:** Sorted, deduplicated `number[]` or `null` if invalid.

###### `handleAutocomplete(interaction)`
- **Purpose:** Main autocomplete handler.
- **Flow for `season` option:**
  1. If subcommand isn't "series" → return empty
  2. If no title selected yet → return `[{ name: "Select a title first", value: "_" }]`
  3. Extract TMDB ID from the selected title value
  4. Fetch seasons via `overseerr.getTvSeasons(tmdbId)`
  5. Filter seasons by the user's current text input
  6. Build choices: each season gets a badge prefix
  7. Prepend "All Seasons" option (if query matches)
  8. If input contains commas/spaces → add a multi-season shortcut choice at the top (e.g. `"Seasons 1, 5, 6"`)
  9. Return up to 25 choices
- **Flow for `title` option:**
  1. If query is < 3 characters → return empty (avoid noisy results)
  2. Search Overseerr via `overseerr.search(query, type)`
  3. Map results to choices: `"{badge}{title} ({year})"` → value `"{type}:{tmdbId}"`
  4. Truncate name to 100 chars (Discord limit)
  5. Return up to 25 choices
- **Error handling:** Catches all errors, logs them, tries to respond with empty array (interaction may have expired).

---

#### `buttons/index.js` — Button Router

**Location:** [`src/handlers/buttons/index.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/handlers/buttons/index.js)

Routes button interactions by `customId` prefix:

| Prefix | Handler |
|--------|---------|
| `cancel_request_` | `myrequests.handleCancelRequest()` |
| `myrequests_page_` | `myrequests.handlePageNavigation()` |

Unknown button IDs are logged as warnings.

---

#### `buttons/request.js` — Request Modal Handler

**Location:** [`src/handlers/buttons/request.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/handlers/buttons/request.js)

Handles modal submissions for media requests (triggered by request buttons, not currently used in the active command flow but still wired).

##### Functions

###### `parseRequestModalCustomId(customId)`
- **Purpose:** Parse a modal's `customId` string.
- **Format:** `request_modal_{type}_{tmdbId}` (e.g. `"request_modal_tv_1396"`)
- **Returns:** `{ type: "movie"|"tv", tmdbId: string }` or `null` if invalid.

###### `handleRequestModal(interaction)`
- **Purpose:** Process a modal submission for a media request.
- **Flow:**
  1. Defers reply (ephemeral)
  2. Parses `customId` to get type and TMDB ID
  3. Reads quality input from modal text field (`"4k"` → `is4k = true`, anything else → `false`)
  4. Checks user is linked to Overseerr
  5. Re-checks media status (prevents double-requests between modal open and submit)
  6. Submits request via `createMovieRequest()` or `createTvRequest()`
  7. On success: adds to pending notifications, replies with success
  8. On failure: replies with error

---

### Services

---

#### `database.js` — SQLite Database

**Location:** [`src/services/database.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/services/database.js)

Manages all persistent data using `better-sqlite3` (synchronous SQLite).

##### Database Path Resolution

| `NODE_ENV` | Path |
|-----------|------|
| `production` | `data/movies.db` |
| `test` | `:memory:` (in-memory, no file) |
| anything else | `data/movies_dev.db` |

##### Initialisation

- Runs on `require()` (module load)
- Creates `data/` directory if it doesn't exist
- Enables WAL mode for better concurrent reads
- Creates tables via `CREATE TABLE IF NOT EXISTS`

##### Functions — Overseerr Links

###### `linkOverseerAccount(discordUserId, overseerrUserId, overseerrUsername, plexUsername, linkedBy)`
- `INSERT OR REPLACE` into `overseerr_links`
- Returns `boolean` — whether a row was inserted/updated

###### `getOverseerLink(discordUserId)`
- Returns the full row from `overseerr_links` or `null`
- Used by commands to check if a user is linked and get their `overseerr_user_id`

###### `unlinkOverseerAccount(discordUserId)`
- `DELETE` from `overseerr_links` where `discord_user_id` matches
- Returns `boolean` — success

###### `getAllOverseerLinks()`
- Returns all rows from `overseerr_links`, ordered by `linked_at DESC`
- Used by `/overseerr list`

##### Functions — Pending Notifications

###### `addPendingNotification(discordUserId, requestId, tmdbId, mediaType, title, is4k)`
- `INSERT OR IGNORE` into `pending_notifications`
- Called after a successful request to track it for DM notification
- Returns `boolean` — whether a row was inserted

###### `getAllPendingNotifications()`
- Returns all rows from `pending_notifications`, ordered by `added_at ASC`
- Called by the polling loop and Plex webhook handler

###### `removePendingNotification(requestId)`
- `DELETE` from `pending_notifications` where `request_id` matches
- Called after a DM is successfully sent, or after a request is cancelled

---

#### `overseerr.js` — Overseerr API Service

**Location:** [`src/services/overseerr.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/services/overseerr.js)

The largest module (868 lines). Handles all communication with the Overseerr API.

##### Configuration

Reads from env vars at module load:
- `OVERSEERR_URL`, `OVERSEERR_API_KEY` — required for the API client
- `OVERSEERR_USE_QUALITY_PROFILE_MAPPING` — if `true`, uses profile IDs instead of `is4k` flag
- `OVERSEERR_MOVIE_1080P_PROFILE_ID`, `OVERSEERR_MOVIE_4K_PROFILE_ID`, `OVERSEERR_TV_1080P_PROFILE_ID`, `OVERSEERR_TV_4K_PROFILE_ID` — Radarr/Sonarr profile IDs

Creates an `axios` instance with base URL, API key header, and 10-second timeout. If URL or API key is missing, `api` is `null` and all functions return safe defaults.

##### Internal Helpers

###### `parseOptionalInt(value)`
- Parses a string to integer, returns `null` for empty/invalid values.

###### `normalizeOverseerrStatus(value)`
- Converts status values to numeric codes. Accepts both numbers and string names (`"AVAILABLE"` → `5`).

###### `buildRequestPayload(mediaType, tmdbId, overseerrUserId, is4k, selectedProfileId, requestedSeasons)`
- Builds the JSON payload for `POST /api/v1/request`.
- Three modes:
  1. **Explicit profile ID override** → sets `profileId`, forces `is4k: false`
  2. **Quality profile mapping enabled** → looks up profile ID from env vars, forces `is4k: false`
  3. **Default** → sets `is4k` flag, lets Overseerr decide the profile
- For TV requests, includes `seasons` field.
- Returns the payload object, or `{ success: false, error: "..." }` if mapping is enabled but profile ID is missing.

###### `getMappedProfileId(mediaType, is4k)`
- Returns the correct env-var profile ID for the media type and quality combination.

###### `getMissingProfileError(mediaType, is4k)`
- Returns a descriptive error string when a required profile ID env var is missing.

###### `logQualityProfileMappingConfig()`
- Logs the current quality profile mapping configuration at startup. Warns if mapping is enabled but some profile IDs are missing.

###### `parseMediaInfo(mediaInfo)`
- Derives boolean availability flags from an Overseerr `mediaInfo` object.
- **Returns:** `{ available, partiallyAvailable, available4k, partiallyAvailable4k, requested, requested4k, processing, processing4k, mediaInfo }`
- Used by `getMovieStatus()`, `getTvStatus()`, and indirectly by autocomplete.

##### Public Functions

###### `isConfigured()`
- Returns `true` if both `OVERSEERR_URL` and `OVERSEERR_API_KEY` are set.

###### `testConnection()`
- `GET /api/v1/status`
- Returns `{ success: true, version, status: "connected" }` or `{ success: false, error }`.

###### `search(query, type)`
- `GET /api/v1/search?query={encodedQuery}`
- Filters results by `type` (`"movie"`, `"tv"`, or `"all"`) and excludes `"person"` results.
- Returns array of search result objects (each includes `mediaInfo` for availability).
- Returns `[]` on error or empty query.

###### `getMovieStatus(tmdbId)`
- `GET /api/v1/movie/{tmdbId}`
- Parses `mediaInfo` via `parseMediaInfo()`.
- Returns `{ available, partiallyAvailable, requested, processing, ... }`.
- Returns `{ available: false, requested: false, processing: false }` on 404 or error.

###### `getTvStatus(tmdbId)`
- `GET /api/v1/tv/{tmdbId}`
- Same as `getMovieStatus()` but for TV shows.

###### `getTvDetails(tmdbId)`
- `GET /api/v1/tv/{tmdbId}`
- Returns the full response payload (used by `getTvSeasons()` to get season-level data).

###### `getTvSeasons(tmdbId)`
- Calls `getTvDetails()` then normalises each season's status.
- Merges status from three potential sources: `season.status`, `season.mediaInfo.status`, and `mediaInfo.seasons[].status`.
- **Returns:** Sorted array of `{ seasonNumber, status, available, partiallyAvailable, requested, processing }`.
- Filters out season 0 (specials) and seasons with null numbers.

###### `getMediaTitle(mediaType, tmdbId)`
- `GET /api/v1/{movie|tv}/{tmdbId}`
- Returns `title` (movies) or `name` (TV) field, or `null`.
- Used as a fallback when the request response doesn't include a title.

###### `createMovieRequest(tmdbId, overseerrUserId, is4k, selectedProfileId)`
- `POST /api/v1/request` with movie payload.
- **Returns:** `{ success: true, request, requestId }` or `{ success: false, error }`.
- Maps HTTP error codes to user-friendly messages:
  - 409 → "already been requested"
  - 403 → "don't have permission"
  - 429 → "reached your request quota"

###### `createTvRequest(tmdbId, overseerrUserId, is4k, selectedProfileId, requestedSeasons)`
- Same as `createMovieRequest()` but with `mediaType: "tv"` and `seasons` field.

###### `getUserRequests(overseerrUserId)`
- `GET /api/v1/request` with params: `take=50, skip=0, filter=all, sort=added, requestedBy={userId}`.
- Returns up to 50 most recent requests for the user.

###### `deleteRequest(requestId)`
- `DELETE /api/v1/request/{requestId}`
- Returns `{ success: true }` or `{ success: false, error }`.

###### `getAllUsers()`
- `GET /api/v1/user`
- Returns all Overseerr users.

###### `getUserByIdentifier(identifier)`
- Calls `getAllUsers()` then finds a user matching by `displayName`, `email`, or `plexUsername` (case-insensitive).
- Returns user object or `null`.

###### `getRequestById(requestId)`
- `GET /api/v1/request/{requestId}`
- Returns request object or `null` (on 404 or error).
- Used by the notification polling loop.

###### `getRequestProfiles(mediaType)`
- `GET /api/v1/settings/sonarr` (TV) or `/api/v1/settings/radarr` (movies)
- Extracts quality profiles from all configured service instances.
- Deduplicates by profile ID, sorts defaults first.
- **Returns:** Array of `{ id, name, isDefault, is4k }`.

---

#### `plexWebhook.js` — Plex Webhook Server

**Location:** [`src/services/plexWebhook.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/services/plexWebhook.js)

An optional HTTP server that receives Plex `library.new` webhooks for near-instant availability DMs (instead of waiting for the 5-minute poll).

##### Configuration

| Env Var | Default | Description |
|---------|---------|-------------|
| `PLEX_WEBHOOK_ENABLED` | `false` | Master toggle |
| `PLEX_WEBHOOK_HOST` | `0.0.0.0` | Bind address |
| `PLEX_WEBHOOK_PORT` | `8787` | Listen port |
| `PLEX_WEBHOOK_PATH` | `/webhooks/plex` | URL path |
| `PLEX_WEBHOOK_TOKEN` | `""` | Auth token (if empty, no auth required) |

##### Functions

###### `logPlexWebhookConfig()`
- Logs the current webhook configuration at startup.

###### `normalizeTitle(value)`
- Strips diacritics, lowercases, removes non-alphanumeric characters.
- Used for fuzzy title matching when TMDB ID isn't available.

###### `extractBoundary(contentType)`
- Parses the boundary string from a `multipart/form-data` Content-Type header.

###### `extractMultipartPayload(rawBody, contentType)`
- Extracts the JSON payload from a multipart form body (Plex sends webhooks as multipart with a `"payload"` part and optionally a thumb image).

###### `parseWebhookPayload(rawBody, contentType)`
- Parses the webhook body. Supports:
  - `application/json` — direct JSON parse
  - `multipart/form-data` — extract payload part, then JSON parse
- Throws on unsupported content types.

###### `extractGuidValues(metadata)`
- Collects all GUID strings from a Plex metadata object. Checks `guid`, `parentGuid`, `grandparentGuid`, and the `Guid`/`Guids`/`guids` arrays.
- Returns flat array of GUID strings.

###### `extractTmdbId(metadata)`
- Searches all GUIDs for a TMDB match pattern (`tmdb://12345` or `themoviedb://12345`).
- Returns the TMDB ID string or `null`.

###### `extractLibraryEventData(payload)`
- Filters for `library.new` events only.
- Determines media type from `Metadata.type`: `"movie"` → movie, `"show"|"season"|"episode"` → tv.
- **Returns:** `{ mediaType, metadataType, tmdbId, title, year, ratingKey }` or `null` for non-library events.

###### `findMatchingPendingNotifications(pendingNotifications, eventData)`
- Matches incoming Plex event against pending notifications.
- **Priority:** TMDB ID match first, normalised title fallback second.
- Only matches same media type (movie↔movie, tv↔tv).

###### `isAuthorized(requestUrl, headers)`
- Checks auth if `PLEX_WEBHOOK_TOKEN` is set.
- Accepts token via query param (`?token=...`) or `Authorization: Bearer ...` header.
- If no token configured, all requests are authorised.

###### `startPlexWebhookServer(onLibraryNew)`
- Creates an `http.Server` and starts listening.
- **Request handling:**
  1. Only accepts `POST` to the configured path → 404 otherwise
  2. Checks auth → 401 if rejected
  3. Reads full body, parses payload, extracts event data
  4. **Responds 200 immediately** (Plex has a short timeout)
  5. Asynchronously calls `onLibraryNew(eventData)` for notification processing
- Returns the server instance (or `null` if disabled).

---

### Utils

---

#### `logger.js` — Winston Logger

**Location:** [`src/utils/logger.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/utils/logger.js)

##### Behaviour by Environment

| Environment | Level | Format | Output |
|------------|-------|--------|--------|
| Development | `debug` (or `LOG_LEVEL` env) | Coloured, human-readable, `HH:mm:ss` timestamps | Console |
| Production | `info` (or `LOG_LEVEL` env) | JSON with ISO timestamps and stack traces | `logs/error.log` (errors only) + `logs/combined.log` (all) |

File transports in production are capped at 10MB with 3 rotated files each.

##### Custom Methods

###### `logger.success(message, meta)`
- Convenience wrapper: calls `logger.info("✅ " + message, meta)`.

---

#### `commandRegistration.js` — Slash Command Registration

**Location:** [`src/utils/commandRegistration.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/utils/commandRegistration.js)

##### `registerCommands(client)`
- Collects `.data.toJSON()` from all three command modules (`overseerr`, `myrequests`, `request`)
- Calls `REST.put(Routes.applicationCommands(client.user.id), { body: commands })` to register globally
- Global commands are available in all servers the bot is in (takes up to 1 hour to propagate, but usually faster)

---

#### `mediaRequestModal.js` — Modal Builder

**Location:** [`src/utils/mediaRequestModal.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/utils/mediaRequestModal.js)

##### `buildRequestModal(tmdbId, type, title)`
- Builds a Discord modal for quality selection.
- **customId format:** `request_modal_{type}_{tmdbId}`
- Contains one text input: "Quality" — short text, optional, max 3 chars, placeholder "Leave empty for 1080p, type '4k' for 4K".
- Currently used by `buttons/request.js` modal handler.

---

### Messages (i18n)

---

#### `messages/index.js` — Language Loader

**Location:** [`src/messages/index.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/messages/index.js)

- Reads `LANGUAGE` env var (default: `"en"`)
- Loads the corresponding module (`en.js` or `el.js`)
- Falls back to English if the requested language doesn't exist
- Logs which language was loaded

#### Message Catalogues

Both [`en.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/messages/en.js) and [`el.js`](file:///Users/anargyrosvarthalitis/Desktop/dev/projects/discord_moviebot/src/messages/el.js) export the same structure:

| Key Path | Type | Description |
|----------|------|-------------|
| `commandRequestDescription` | `string` | `/request` command description |
| `commandRequestOptionTitle` | `string` | `title` option description |
| `overseerr.notLinked` | `string` | Error: user not linked |
| `overseerr.notLinkedUser(username)` | `fn → string` | Error: specific user not linked |
| `overseerr.alreadyLinked(username, overseerrUsername)` | `fn → string` | Error: user already linked |
| `overseerr.linkSuccess(username, overseerrUsername)` | `fn → string` | Success: user linked |
| `overseerr.linkFailed` | `string` | Error: link creation failed |
| `overseerr.unlinkSuccess(username)` | `fn → string` | Success: user unlinked |
| `overseerr.unlinkFailed` | `string` | Error: unlink failed |
| `overseerr.userNotFound(identifier)` | `fn → string` | Error: Overseerr user not found |
| `overseerr.requestSuccess(title, is4k)` | `fn → string` | Success: request submitted |
| `overseerr.requestSuccessSeason(title, seasonNumber, is4k)` | `fn → string` | Success: single season requested |
| `overseerr.requestSuccessSeasons(title, seasonNumbers, is4k)` | `fn → string` | Success: multiple seasons requested |
| `overseerr.requestFailed(error)` | `fn → string` | Error: request submission failed |
| `overseerr.alreadyAvailable` | `string` | Info: media already on Plex |
| `overseerr.alreadyRequested` | `string` | Info: media already requested |
| `overseerr.seasonRequired` | `string` | Error: no season selected |
| `overseerr.seasonSelectTitleFirst` | `string` | Error: season before title |
| `overseerr.seasonInvalid` | `string` | Error: bad season format |
| `overseerr.seasonNotFound(label)` | `fn → string` | Error: season doesn't exist |
| `overseerr.seasonAlreadyAvailable(label)` | `fn → string` | Info: season on Plex |
| `overseerr.seasonAlreadyRequested(label)` | `fn → string` | Info: season already requested |
| `overseerr.cancelSuccess` | `string` | Success: request cancelled |
| `overseerr.cancelFailed(error)` | `fn → string` | Error: cancel failed |
| `overseerr.dmNotification(title, type, is4k)` | `fn → string` | DM: media now available |
| `overseerr.noRequests` | `string` | Info: no requests yet |
| `overseerr.notConfigured` | `string` | Error: Overseerr not set up |
| `overseerr.connectionSuccess(version)` | `fn → string` | Success: connected |
| `overseerr.connectionFailed(error)` | `fn → string` | Error: connection failed |
| `overseerr.noLinks` | `string` | Info: no linked accounts |
| `overseerr.linkedAccountsList(count)` | `fn → string` | Header for linked list |
| `request.typeLabel` | `string` | "Media type" |
| `request.typeMovie` | `string` | "Movie" |
| `request.typeSeries` | `string` | "Series" |
| `request.modalTitle` | `string` | Modal title |
| `request.modalTitleWith(title)` | `fn → string` | Modal title with name |
| `request.qualityLabel` | `string` | Quality input label |
| `request.qualityPlaceholder` | `string` | Quality input placeholder |
| `request.seasonLabel` | `string` | Season option description |
| `myRequests.commandDescription` | `string` | `/myrequests` description |
| `myRequests.title` | `string` | Embed title |
| `myRequests.linkedAs(username)` | `fn → string` | Embed footer |
| `myRequests.pendingStatus(count)` | `fn → string` | Section header |
| `myRequests.approvedStatus(count)` | `fn → string` | Section header |
| `myRequests.availableStatus(count)` | `fn → string` | Section header |
| `myRequests.showingCount(shown, total)` | `fn → string` | (unused legacy) |
| `myRequests.showingRange(start, end, total)` | `fn → string` | Range text |
| `myRequests.pageIndicator(current, total)` | `fn → string` | Page X/Y |
| `myRequests.requestIdHint` | `string` | Hint about request IDs |
| `myRequests.cancelButton` | `string` | "Cancel" (unused) |
| `myRequests.cancelButtonFor(requestId)` | `fn → string` | "Cancel #123" |
| `myRequests.previousPage` | `string` | "Previous" |
| `myRequests.nextPage` | `string` | "Next" |
| `overseerrCommand.description` | `string` | `/overseerr` description |
| `overseerrCommand.linkDescription` | `string` | `link` subcommand description |
| `overseerrCommand.linkUserOption` | `string` | `user` option description |
| `overseerrCommand.linkIdentifierOption` | `string` | `identifier` option description |
| `overseerrCommand.unlinkDescription` | `string` | `unlink` subcommand description |
| `overseerrCommand.unlinkUserOption` | `string` | `user` option description |
| `overseerrCommand.statusDescription` | `string` | `status` subcommand description |
| `overseerrCommand.listDescription` | `string` | `list` subcommand description |
| `errors.genericError` | `string` | Catch-all error message |

---

## Database Schema

### `overseerr_links`

Maps Discord users to Overseerr accounts.

| Column | Type | Constraints | Description |
|--------|------|------------|-------------|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Row ID |
| `discord_user_id` | `TEXT` | `UNIQUE NOT NULL` | Discord user snowflake ID |
| `overseerr_user_id` | `TEXT` | `NOT NULL` | Overseerr user ID |
| `overseerr_username` | `TEXT` | | Overseerr display name |
| `plex_username` | `TEXT` | | Plex username |
| `linked_at` | `DATETIME` | `DEFAULT CURRENT_TIMESTAMP` | When the link was created |
| `linked_by` | `TEXT` | | Discord ID of the admin who created the link |

### `pending_notifications`

Tracks requests that should trigger a DM when the media becomes available.

| Column | Type | Constraints | Description |
|--------|------|------------|-------------|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Row ID |
| `discord_user_id` | `TEXT` | `NOT NULL` | Who to DM |
| `request_id` | `TEXT` | `NOT NULL UNIQUE` | Overseerr request ID |
| `tmdb_id` | `TEXT` | `NOT NULL` | TMDB ID for matching |
| `media_type` | `TEXT` | `NOT NULL CHECK (IN ('movie', 'tv'))` | Media type |
| `title` | `TEXT` | `NOT NULL` | Display title (for DM text and title-based matching) |
| `is4k` | `INTEGER` | `DEFAULT 0` | 1 if 4K request |
| `added_at` | `DATETIME` | `DEFAULT CURRENT_TIMESTAMP` | When the notification was registered |

---

## Data Flow Diagrams

### Request Flow

```
User types /request movie title:inception
  │
  ├─ Autocomplete triggers (every keystroke after 3 chars)
  │   └─ overseerr.search("inception", "movie")
  │       └─ GET /api/v1/search?query=inception
  │           └─ Returns results with mediaInfo (availability inline)
  │               └─ Choices shown with 🟢🟠🟡 badges
  │
  ├─ User selects "Inception (2010)" → value = "movie:27205"
  │
  └─ User submits command
      │
      ├─ Check: Overseerr configured? ─── No ──→ ❌ Error
      ├─ Check: User linked? ───────────── No ──→ ❌ "Not linked"
      ├─ Check: Already available? ──────── Yes ─→ 🟢 "Already available"
      ├─ Check: Already requested? ──────── Yes ─→ 🟡 "Already requested"
      │
      └─ overseerr.createMovieRequest("27205", overseerrUserId, false)
          └─ POST /api/v1/request { mediaType: "movie", mediaId: 27205, ... }
              │
              ├─ Success → ✅ "Inception has been requested!"
              │             └─ addPendingNotification(userId, requestId, ...)
              │
              └─ Failure → ❌ Error message (409/403/429/generic)
```

### Notification Flow

```
Two parallel paths deliver availability notifications:

PATH 1: Overseerr Polling (every 5 minutes)
  │
  └─ processPendingNotifications()
      └─ For each pending notification:
          └─ getRequestById(requestId)
              └─ GET /api/v1/request/{id}
                  └─ media.status === 4 or 5?
                      ├─ Yes → DM user → remove from DB
                      └─ No  → skip (still processing)

PATH 2: Plex Webhook (near-instant, optional)
  │
  └─ Plex sends POST /webhooks/plex (library.new event)
      └─ parseWebhookPayload() → extractLibraryEventData()
          └─ findMatchingPendingNotifications()
              ├─ Match by TMDB ID (primary)
              └─ Match by normalised title (fallback)
                  └─ DM user → remove from DB
```

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | No | `development` | `development`, `production`, or `test` |
| `LANGUAGE` | No | `en` | Bot language: `en` or `el` |
| `LOG_LEVEL` | No | `debug` (dev) / `info` (prod) | Winston log level |
| `DISCORD_TOKEN` | **Yes** | — | Discord bot token |
| `OVERSEERR_URL` | **Yes** | — | Overseerr base URL (e.g. `http://localhost:5055`) |
| `OVERSEERR_API_KEY` | **Yes** | — | Overseerr API key |
| `OVERSEERR_USE_QUALITY_PROFILE_MAPPING` | No | `false` | Use fixed profile IDs instead of `is4k` flag |
| `OVERSEERR_MOVIE_1080P_PROFILE_ID` | Conditional | — | Radarr profile ID for 1080p movies |
| `OVERSEERR_MOVIE_4K_PROFILE_ID` | Conditional | — | Radarr profile ID for 4K movies |
| `OVERSEERR_TV_1080P_PROFILE_ID` | Conditional | — | Sonarr profile ID for 1080p TV |
| `OVERSEERR_TV_4K_PROFILE_ID` | Conditional | — | Sonarr profile ID for 4K TV |
| `PLEX_WEBHOOK_ENABLED` | No | `false` | Enable Plex webhook server |
| `PLEX_WEBHOOK_HOST` | No | `0.0.0.0` | Webhook server bind address |
| `PLEX_WEBHOOK_PORT` | No | `8787` | Webhook server port |
| `PLEX_WEBHOOK_PATH` | No | `/webhooks/plex` | Webhook URL path |
| `PLEX_WEBHOOK_TOKEN` | No | `""` | Auth token (empty = no auth) |

---

## Overseerr API Status Codes

### Media Status (from `mediaInfo.status`)

| Code | Name | Meaning |
|------|------|---------|
| 1 | `UNKNOWN` | Not in system |
| 2 | `PENDING` | Request pending |
| 3 | `PROCESSING` | Being downloaded |
| 4 | `PARTIALLY_AVAILABLE` | Some episodes/parts available |
| 5 | `AVAILABLE` | Fully available on Plex |

### Request Status (from `request.status`)

| Code | Name | Meaning |
|------|------|---------|
| 1 | `PENDING_APPROVAL` | Awaiting admin approval |
| 2 | `APPROVED` | Approved, processing |
| 3 | `DECLINED` | Admin declined the request |
| 4 | `AVAILABLE` | Media is available |
