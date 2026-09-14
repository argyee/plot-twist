/**
 * Request Modal Handler
 * Handles Overseerr request modal submissions for movies and TV series
 */

const overseerr = require("../../services/overseerr");
const {
    getOverseerLink,
    addPendingNotification,
} = require("../../services/database");
const messages = require("../../messages");
const logger = require("../../utils/logger");

/**
 * Parse request modal customId
 * Format: request_modal_{type}_{tmdbId}
 * @param {string} customId
 * @returns {{type: 'movie'|'tv', tmdbId: string}|null}
 */
function parseRequestModalCustomId(customId) {
    const parts = customId.split("_");
    if (parts.length < 4 || parts[0] !== "request" || parts[1] !== "modal") {
        return null;
    }

    const type = parts[2] === "tv" ? "tv" : "movie";
    const tmdbId = parts.slice(3).join("_");

    if (!tmdbId) {
        return null;
    }

    return {type, tmdbId};
}

/**
 * Handle request modal submission
 * @param {ModalSubmitInteraction} interaction - Discord modal interaction
 */
async function handleRequestModal(interaction) {
    await interaction.deferReply({ephemeral: true});

    const parsed = parseRequestModalCustomId(interaction.customId);
    if (!parsed) {
        logger.warn("Invalid request modal customId", {
            customId: interaction.customId,
            userId: interaction.user.id,
        });
        return await interaction.editReply({
            content: messages.errors.genericError,
        });
    }

    const {type, tmdbId} = parsed;
    const userId = interaction.user.id;
    const qualityInput = interaction.fields.getTextInputValue("quality").toLowerCase();
    const is4k = qualityInput === "4k";

    logger.debug("Media request modal submitted", {
        tmdbId,
        type,
        userId,
        user: interaction.user.tag,
        is4k,
    });

    // Get user's Overseerr link
    const link = getOverseerLink(userId);
    if (!link) {
        logger.warn("Media request modal blocked - user not linked", {
            tmdbId,
            type,
            userId,
        });
        return await interaction.editReply({
            content: messages.overseerr.notLinked,
        });
    }

    // Check status again to prevent double-requests
    const status =
        type === "tv"
            ? await overseerr.getTvStatus(tmdbId)
            : await overseerr.getMovieStatus(tmdbId);

    if (status.available) {
        logger.info("Request modal blocked - media already available", {
            tmdbId,
            type,
            userId,
        });
        return await interaction.editReply({
            content: messages.overseerr.alreadyAvailable,
        });
    }

    if (status.requested || status.processing) {
        logger.info("Request modal blocked - media already requested", {
            tmdbId,
            type,
            userId,
        });
        return await interaction.editReply({
            content: messages.overseerr.alreadyRequested,
        });
    }

    // Submit request to Overseerr
    logger.debug("Submitting media request to Overseerr", {
        tmdbId,
        type,
        userId,
        overseerrUserId: link.overseerr_user_id,
        is4k,
    });

    const result =
        type === "tv"
            ? await overseerr.createTvRequest(tmdbId, link.overseerr_user_id, is4k)
            : await overseerr.createMovieRequest(tmdbId, link.overseerr_user_id, is4k);

    if (result.success) {
        const media = result.request?.media || {};
        const resolvedTitle =
            media.title ||
            media.name ||
            (await overseerr.getMediaTitle(type, tmdbId));
        const mediaTitle =
            resolvedTitle || `${type === "tv" ? "Series" : "Movie"} ${tmdbId}`;

        if (result.requestId) {
            addPendingNotification(
                userId,
                result.requestId,
                tmdbId,
                type,
                mediaTitle,
                is4k
            );
        }

        await interaction.editReply({
            content: messages.overseerr.requestSuccess(mediaTitle, is4k),
        });

        logger.info("Media request created from modal", {
            mediaTitle,
            tmdbId,
            type,
            discordUser: interaction.user.tag,
            is4k,
            requestId: result.requestId,
        });
    } else {
        logger.error("Media request failed", {
            tmdbId,
            type,
            userId,
            error: result.error,
            is4k,
        });
        await interaction.editReply({
            content: messages.overseerr.requestFailed(result.error),
        });
    }
}

module.exports = {handleRequestModal};
