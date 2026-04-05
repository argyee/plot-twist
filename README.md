# Discord Plex Request Bot

A focused Discord bot for submitting and managing Plex requests through Overseerr.

## Features

- Request both movies and series with `/request`
- Autocomplete powered by Overseerr search (`movie` + `tv`)
- Availability shown during autocomplete:
  - 🟢 already available
  - 🟡 already requested/processing
- Optional 4K selection via modal
- View your requests with `/myrequests`
- Cancel pending requests directly from `/myrequests`
- Admin account linking via `/overseerr` subcommands
- DM notifications when requested media becomes available
- English and Greek localization (`LANGUAGE=en|el`)

## Commands

- `/request type:<movie|series> title:<autocomplete>`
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
```

1. Start the bot:

```bash
npm start
```

## Notes

- Request notifications are polled every 5 minutes from Overseerr request status.
- SQLite is used for user link mapping and pending DM notification tracking.
- Slash commands are registered globally on startup.

## Testing

```bash
npm test
```
