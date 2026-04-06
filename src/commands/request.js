/**
 * Request Command
 * Quick movie/series request to Overseerr
 */

const {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
} = require("discord.js");
const overseerr = require("../services/overseerr");
const {getOverseerLink, addPendingNotification} = require("../services/database");
const messages = require("../messages");
const logger = require("../utils/logger");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("request")
        .setDescription(messages.commandRequestDescription)
        .addStringOption((option) =>
            option
                .setName("type")
                .setDescription(messages.request.typeLabel)
                .setRequired(true)
                .addChoices(
                    {
                        name: messages.request.typeMovie,
                        value: "movie",
                    },
                    {
                        name: messages.request.typeSeries,
                        value: "series",
                    }
                )
        )
        .addStringOption((option) =>
            option
                .setName("title")
                .setDescription(messages.commandRequestOptionTitle)
                .setRequired(true)
                .setAutocomplete(true)
        )
        .addStringOption((option) =>
            option
                .setName("quality")
                .setDescription("Request quality")
                .setRequired(false)
                .addChoices(
                    {
                        name: "1080p",
                        value: "1080p",
                    },
                    {
                        name: "4K",
                        value: "4k",
                    }
                )
        ),

    /**
     * Execute /request command
     * @param {ChatInputCommandInteraction} interaction
     */
    async execute(interaction) {
        logger.debug("Request command executed", {
            userId: interaction.user.id,
            user: interaction.user.tag,
        });

        // Check if Overseerr is configured
        if (!overseerr.isConfigured()) {
            logger.warn("Request command used but Overseerr not configured", {
                userId: interaction.user.id,
                user: interaction.user.tag,
            });
            return await interaction.reply({
                content: messages.overseerr.notConfigured,
                ephemeral: true,
            });
        }

        // Check if user is linked to Overseerr
        const link = getOverseerLink(interaction.user.id);
        if (!link) {
            logger.debug("Request command blocked - user not linked", {
                userId: interaction.user.id,
                user: interaction.user.tag,
            });
            return await interaction.reply({
                content: messages.overseerr.notLinked,
                ephemeral: true,
            });
        }

        const selectedType = interaction.options.getString("type");
        const selectedTitle = interaction.options.getString("title");
        const [valueType, valueId] = selectedTitle.includes(":")
            ? selectedTitle.split(":")
            : [selectedType === "series" ? "tv" : "movie", selectedTitle];

        const mediaType = valueType === "tv" ? "tv" : "movie";
        const tmdbId = valueId;
        const quality = interaction.options.getString("quality") || "1080p";
        const is4k = quality === "4k";

        logger.debug("Processing media request", {
            selectedType,
            mediaType,
            tmdbId,
            userId: interaction.user.id,
            user: interaction.user.tag,
            overseerrUserId: link.overseerr_user_id,
            is4k,
        });

        // Check current status
        const status =
            mediaType === "tv"
                ? await overseerr.getTvStatus(tmdbId)
                : await overseerr.getMovieStatus(tmdbId);

        logger.debug("Media status checked for request", {
            tmdbId,
            mediaType,
            available: status.available,
            requested: status.requested,
            processing: status.processing,
            userId: interaction.user.id,
        });

        if (status.available) {
            logger.info("Request blocked - media already available", {
                tmdbId,
                mediaType,
                userId: interaction.user.id,
            });
            return await interaction.reply({
                content: messages.overseerr.alreadyAvailable,
                ephemeral: true,
            });
        }

        if (status.requested || status.processing) {
            logger.info("Request blocked - media already requested", {
                tmdbId,
                mediaType,
                userId: interaction.user.id,
            });
            return await interaction.reply({
                content: messages.overseerr.alreadyRequested,
                ephemeral: true,
            });
        }

        const result =
            mediaType === "tv"
                ? await overseerr.createTvRequest(
                    tmdbId,
                    link.overseerr_user_id,
                    is4k
                )
                : await overseerr.createMovieRequest(
                    tmdbId,
                    link.overseerr_user_id,
                    is4k
                );

        if (result.success) {
            const media = result.request?.media || {};
            const resolvedTitle =
                media.title ||
                media.name ||
                (await overseerr.getMediaTitle(mediaType, tmdbId));
            const mediaTitle =
                resolvedTitle || `${mediaType === "tv" ? "Series" : "Movie"} ${tmdbId}`;

            addPendingNotification(
                interaction.user.id,
                result.requestId,
                tmdbId,
                mediaType,
                mediaTitle,
                is4k
            );

            await interaction.reply({
                content: messages.overseerr.requestSuccess(mediaTitle, is4k),
                ephemeral: true,
            });

            logger.info("Media request created from command", {
                mediaTitle,
                tmdbId,
                mediaType,
                discordUser: interaction.user.tag,
                is4k,
                requestId: result.requestId,
            });
            return;
        }

        logger.error("Media request failed from command", {
            tmdbId,
            mediaType,
            userId: interaction.user.id,
            error: result.error,
            is4k,
        });

        await interaction.reply({
            content: messages.overseerr.requestFailed(result.error),
            ephemeral: true,
        });
    },
};
