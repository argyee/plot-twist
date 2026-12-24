/**
 * Availability Notifications
 * Sends a DM when requested media becomes available. Triggered by the Seerr
 * polling loop and by Plex webhooks.
 */

const {RESTJSONErrorCodes} = require("discord.js");
const messages = require("../messages");
const logger = require("../utils/logger");
const {isRequestAvailable} = require("../utils/requestStatus");
const {
    getAllPendingNotifications,
    isNotificationPending,
    removePendingNotification,
} = require("./database");
const {getRequestById} = require("./overseerr");
const {findMatchingPendingNotifications} = require("./plexWebhook");

// The user can't receive DMs from the bot, so trying again won't help
const UNDELIVERABLE_CODES = new Set([
    RESTJSONErrorCodes.CannotSendMessagesToThisUser,
    RESTJSONErrorCodes.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds,
    RESTJSONErrorCodes.UnknownUser,
]);

/**
 * @param {Client} client - Discord client instance
 */
function createNotificationService(client) {
    // Requests being handled now, so that a poll and a webhook can't both send the DM
    const inFlight = new Set();

    async function sendNotification(item, source) {
        const logContext = {
            source,
            discordUserId: item.discord_user_id,
            requestId: item.request_id,
            title: item.title,
            mediaType: item.media_type,
        };

        try {
            const user = await client.users.fetch(item.discord_user_id);
            await user.send(
                messages.overseerr.dmNotification(item.title, item.media_type, !!item.is4k)
            );
        } catch (error) {
            if (!UNDELIVERABLE_CODES.has(error.code)) throw error;

            removePendingNotification(item.request_id);
            logger.warn("Dropped availability notification - user can't receive DMs", {
                ...logContext,
                error: error.message,
            });
            return;
        }

        removePendingNotification(item.request_id);
        logger.info("Sent availability DM notification", logContext);
    }

    /**
     * Handle one pending notification
     * @param {Object} item - Row from pending_notifications
     * @param {string} source - Where the trigger came from, for logging
     * @param {boolean} confirmed - True when the media is already known to be available
     */
    async function processItem(item, source, confirmed = false) {
        if (inFlight.has(item.request_id) || !isNotificationPending(item.request_id)) {
            return;
        }
        inFlight.add(item.request_id);

        try {
            if (!confirmed) {
                // Throws when Seerr can't be reached. Null means that the request is gone.
                const request = await getRequestById(item.request_id);

                if (!request) {
                    removePendingNotification(item.request_id);
                    logger.info("Dropped pending notification - request no longer exists", {
                        requestId: item.request_id,
                        title: item.title,
                    });
                    return;
                }

                if (!isRequestAvailable(request)) return;
            }

            await sendNotification(item, source);
        } catch (error) {
            logger.warn("Failed to process pending notification, will retry", {
                source,
                requestId: item.request_id,
                discordUserId: item.discord_user_id,
                error: error.message,
            });
        } finally {
            inFlight.delete(item.request_id);
        }
    }

    async function processPendingNotifications() {
        const pending = getAllPendingNotifications();
        if (pending.length === 0) return;

        logger.debug("Processing pending notification queue", {count: pending.length});

        for (const item of pending) {
            await processItem(item, "overseerr-poll");
        }
    }

    /**
     * @param {Object} eventData - Parsed Plex library.new event
     * @returns {Promise<number>} Number of pending notifications that matched
     */
    async function processPlexWebhookAvailability(eventData) {
        const matches = findMatchingPendingNotifications(getAllPendingNotifications(), eventData);

        // A new movie is complete. A series event can be for any episode of any season, so
        // check the requested seasons in Seerr first. The polling loop retries later.
        const confirmed = eventData.mediaType === "movie";

        for (const item of matches) {
            await processItem(item, "plex-webhook", confirmed);
        }

        return matches.length;
    }

    return {processPendingNotifications, processPlexWebhookAvailability};
}

module.exports = {createNotificationService};
