/**
 * Discord Movie Bot - Main Entry Point
 * A Discord bot for Plex media requests
 */

const {Client, GatewayIntentBits} = require("discord.js");
require("dotenv").config({override: true});
const logger = require("./utils/logger");
const {createNotificationService} = require("./services/notifications");
const {logPlexWebhookConfig, startPlexWebhookServer} = require("./services/plexWebhook");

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

const {processPendingNotifications, processPlexWebhookAvailability} =
    createNotificationService(client);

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
