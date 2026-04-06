/**
 * Discord Movie Bot - Main Entry Point
 * A Discord bot for Plex media requests
 */

const {Client, GatewayIntentBits} = require("discord.js");
require("dotenv").config({override: true});
const messages = require("./messages");
const logger = require("./utils/logger");
const {
    getAllPendingNotifications,
    removePendingNotification,
} = require("./services/database");
const {getRequestById} = require("./services/overseerr");
const {
    findMatchingPendingNotifications,
    logPlexWebhookConfig,
    startPlexWebhookServer,
} = require("./services/plexWebhook");

// Event handlers
const handleReady = require("./events/ready");
const handleInteractionCreate = require("./events/interactionCreate");

// Initialize Discord client
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
    ],
});

const NOTIFICATION_POLL_INTERVAL_MS = 5 * 60 * 1000;

async function sendAvailabilityNotification(item, source) {
    const user = await client.users.fetch(item.discord_user_id);
    await user.send(
        messages.overseerr.dmNotification(
            item.title,
            item.media_type,
            !!item.is4k
        )
    );

    removePendingNotification(item.request_id);

    logger.info("Sent availability DM notification", {
        source,
        discordUserId: item.discord_user_id,
        requestId: item.request_id,
        title: item.title,
        mediaType: item.media_type,
    });
}

async function processPlexWebhookAvailability(eventData) {
    const pending = getAllPendingNotifications();
    const matches = findMatchingPendingNotifications(pending, eventData);

    for (const item of matches) {
        try {
            await sendAvailabilityNotification(item, "plex-webhook");
        } catch (error) {
            logger.warn("Failed to send Plex webhook availability notification", {
                requestId: item.request_id,
                discordUserId: item.discord_user_id,
                error: error.message,
            });
        }
    }

    return matches.length;
}

async function processPendingNotifications() {
    const pending = getAllPendingNotifications();
    if (pending.length === 0) {
        return;
    }

    logger.debug("Processing pending notification queue", {count: pending.length});

    for (const item of pending) {
        try {
            const request = await getRequestById(item.request_id);

            if (!request) {
                removePendingNotification(item.request_id);
                continue;
            }

            const status = request.media?.status || 0;
            const isAvailable = status === 4 || status === 5;
            if (!isAvailable) {
                continue;
            }

            await sendAvailabilityNotification(item, "overseerr-poll");
        } catch (error) {
            logger.warn("Failed to process pending notification", {
                requestId: item.request_id,
                discordUserId: item.discord_user_id,
                error: error.message,
            });
        }
    }
}

// Register event handlers
client.once("clientReady", () => {
    handleReady(client);
    logPlexWebhookConfig();
    startPlexWebhookServer(processPlexWebhookAvailability);

    processPendingNotifications().catch((error) => {
        logger.error("Initial pending notification processing failed", {
            error: error.message,
        });
    });

    setInterval(() => {
        processPendingNotifications().catch((error) => {
            logger.error("Periodic notification processing failed", {
                error: error.message,
            });
        });
    }, NOTIFICATION_POLL_INTERVAL_MS);
});
client.on("interactionCreate", (interaction) =>
    handleInteractionCreate(client, interaction)
);

// Login to Discord
client.login(process.env.DISCORD_TOKEN);
