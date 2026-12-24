# Discord Plex Request Bot

A focused Discord bot for submitting and managing Plex requests through Overseerr.

## Features

- Request both movies and series with `/request`
- Autocomplete powered by Overseerr search (`movie` + `tv`)
- Availability shown during autocomplete:
  - 🟢 already available
  - 🟠 partially available (series)
  - 🟡 already requested/processing
- Optional 4K selection via `/request quality`
- Season selection for series requests via `/request season`
- View your requests with `/myrequests`
- Cancel requests that aren't available yet directly from `/myrequests`
- Account linking via `/overseerr` subcommands, for server administrators only
- DM notifications when requested media becomes available
- Optional Plex webhook receiver for near-instant availability DMs
- English and Greek localization (`LANGUAGE=en|el`)

## Commands

- `/request movie title:<autocomplete> [quality:<1080p|4k>]`
- `/request series title:<autocomplete> season:<all|1|1,5,6> [quality:<1080p|4k>]`
- `/myrequests`
- `/overseerr link user:<discord-user> identifier:<overseerr-username-or-email>`
- `/overseerr unlink user:<discord-user>`
- `/overseerr status`
- `/overseerr list`

## Requirements

- Node.js 18+
- Discord bot token
- Overseerr instance with API key

## Setup

1. Install dependencies:

```bash
npm install
```

1. Configure environment variables in `.env`:

```env
NODE_ENV=development
LANGUAGE=en
DISCORD_TOKEN=your_discord_bot_token
OVERSEERR_URL=http://your-overseerr-url:5055
OVERSEERR_API_KEY=your_overseerr_api_key
LOG_LEVEL=info

# Optional: request 4K through a quality profile
OVERSEERR_USE_QUALITY_PROFILE_MAPPING=false
OVERSEERR_MOVIE_4K_PROFILE_ID=
OVERSEERR_TV_4K_PROFILE_ID=

# Optional: Plex webhook notifications
PLEX_WEBHOOK_ENABLED=false
PLEX_WEBHOOK_HOST=0.0.0.0
PLEX_WEBHOOK_PORT=8787
PLEX_WEBHOOK_PATH=/webhooks/plex
PLEX_WEBHOOK_TOKEN=
```

- If `OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true`, the bot sends 4K requests to the default
  server with a `profileId`:
  - Movies use `OVERSEERR_MOVIE_4K_PROFILE_ID` (a Radarr profile)
  - Series use `OVERSEERR_TV_4K_PROFILE_ID` (a Sonarr profile)
  - 1080p requests have no `profileId`, so Overseerr uses its default profile, or its anime
    profile for anime series
  - A title that is already available can't be upgraded to 4K from the bot
- If `OVERSEERR_USE_QUALITY_PROFILE_MAPPING=false` (default), 1080p sends standard requests
  and 4K follows Overseerr's native 4K request path.
- If `PLEX_WEBHOOK_ENABLED=true`, configure Plex Webhooks to POST to:
  `http://YOUR_HOST:8787/webhooks/plex?token=YOUR_TOKEN`
- Plex `library.new` events are matched to pending requests by TMDB identifier when present,
  with title-based fallback.
- A matching movie is announced right away. For series, the bot first checks in Overseerr that
  every requested season is complete, so a season that is still airing is announced when its
  last episode arrives.
- The existing Overseerr polling loop remains as a fallback if Plex webhook delivery fails.

1. Start the bot:

```bash
npm start
```

## Notes

- Request notifications are polled every 5 minutes from Overseerr request status.
- SQLite is used for user link mapping and pending DM notification tracking.
- Slash commands are registered globally on startup.
- `/overseerr` is limited to administrators. To allow other roles, use Server Settings →
  Integrations in Discord.

## Testing

```bash
npm test
```
