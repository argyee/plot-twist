/**
 * Request Command
 * Quick movie/series request to Overseerr
 */

const {
    SlashCommandBuilder,
    ChatInputCommandInteraction,
} = require("discord.js");
const overseerr = require("../services/overseerr");
const {getOverseerLink} = require("../services/database");
const {buildRequestModal} = require("../utils/mediaRequestModal");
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

        logger.debug("Processing media request", {
            selectedType,
            mediaType,
            tmdbId,
            userId: interaction.user.id,
            user: interaction.user.tag,
            overseerrUserId: link.overseerr_user_id,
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

        const modalTitle = selectedTitle.includes(":") ? null : selectedTitle;

        logger.debug("Showing request modal", {
            tmdbId,
            mediaType,
            title: modalTitle,
            userId: interaction.user.id,
        });
        const modal = buildRequestModal(tmdbId, mediaType, modalTitle);
        await interaction.showModal(modal);
    },
};
