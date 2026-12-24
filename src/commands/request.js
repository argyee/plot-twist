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

function parseSeasonSelection(rawValue) {
    const normalizedValue = (rawValue || "").trim().toLowerCase();

    if (!normalizedValue) {
        return {valid: false};
    }

    if (normalizedValue === "all") {
        return {
            valid: true,
            requestedSeasons: "all",
            seasonNumbers: [],
        };
    }

    const tokens = normalizedValue
        .split(/[,\s]+/)
        .map((token) => token.trim())
        .filter(Boolean);

    if (tokens.length === 0) {
        return {valid: false};
    }

    const seasonNumbers = [];
    for (const token of tokens) {
        const parsed = Number.parseInt(token, 10);
        if (!Number.isInteger(parsed) || parsed < 1) {
            return {valid: false};
        }
        if (!seasonNumbers.includes(parsed)) {
            seasonNumbers.push(parsed);
        }
    }

    seasonNumbers.sort((a, b) => a - b);

    return {
        valid: true,
        requestedSeasons: seasonNumbers,
        seasonNumbers,
    };
}

/**
 * Read the TMDB ID from a title option. Only values from the autocomplete list are valid:
 * typed text may look like an ID, for example the movie "1917".
 * @param {string} value - Title option value, such as "movie:550"
 * @param {'movie'|'tv'} mediaType - Type expected by the subcommand
 * @returns {string|null}
 */
function parseTitleSelection(value, mediaType) {
    const match = /^(movie|tv):(\d+)$/.exec((value || "").trim());
    return match && match[1] === mediaType ? match[2] : null;
}

function formatSeasonLabel(seasonNumbers) {
    if (seasonNumbers.length === 1) {
        return `Season ${seasonNumbers[0]}`;
    }
    return `Seasons ${seasonNumbers.join(", ")}`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("request")
        .setDescription(messages.commandRequestDescription)
        .addSubcommand((subcommand) =>
            subcommand
                .setName("movie")
                .setDescription(messages.request.typeMovie)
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
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName("series")
                .setDescription(messages.request.typeSeries)
                .addStringOption((option) =>
                    option
                        .setName("title")
                        .setDescription(messages.commandRequestOptionTitle)
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName("season")
                        .setDescription(messages.request.seasonLabel)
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
                )
        ),

    /**
     * Execute /request command
     * @param {ChatInputCommandInteraction} interaction
     */
    async execute(interaction) {
        await interaction.deferReply({ephemeral: true});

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
            return await interaction.editReply({
                content: messages.overseerr.notConfigured,
            });
        }

        // Check if user is linked to Overseerr
        const link = getOverseerLink(interaction.user.id);
        if (!link) {
            logger.debug("Request command blocked - user not linked", {
                userId: interaction.user.id,
                user: interaction.user.tag,
            });
            return await interaction.editReply({
                content: messages.overseerr.notLinked,
            });
        }

        const selectedType = interaction.options.getSubcommand();
        const selectedTitle = interaction.options.getString("title");
        const mediaType = selectedType === "series" ? "tv" : "movie";
        const tmdbId = parseTitleSelection(selectedTitle, mediaType);

        if (!tmdbId) {
            return await interaction.editReply({
                content: messages.overseerr.titleNotSelected,
            });
        }

        const quality = interaction.options.getString("quality") || "1080p";
        const selectedSeason = interaction.options.getString("season");
        const is4k = quality === "4k";
        let requestedSeasons = "all";
        let requestedSeasonNumbers = [];

        if (mediaType === "tv") {
            if (!selectedSeason) {
                return await interaction.editReply({
                    content: messages.overseerr.seasonRequired,
                });
            }

            if (selectedSeason === "_") {
                return await interaction.editReply({
                    content: messages.overseerr.seasonSelectTitleFirst,
                });
            }

            const parsedSeasonSelection = parseSeasonSelection(selectedSeason);
            if (!parsedSeasonSelection.valid) {
                return await interaction.editReply({
                    content: messages.overseerr.seasonInvalid,
                });
            }

            requestedSeasons = parsedSeasonSelection.requestedSeasons;
            requestedSeasonNumbers = parsedSeasonSelection.seasonNumbers;
        }

        logger.debug("Processing media request", {
            selectedType,
            mediaType,
            tmdbId,
            userId: interaction.user.id,
            user: interaction.user.tag,
            overseerrUserId: link.overseerr_user_id,
            is4k,
            selectedSeason,
            requestedSeasons,
            requestedSeasonNumbers,
        });

        // With profile mapping, 1080p and 4K share one status and Seerr can't upgrade a title
        // that is already there. Otherwise 4K has its own server and its own status.
        const separate4k = is4k && !overseerr.usesQualityProfileMapping();
        const alreadyAvailableMessage =
            is4k && !separate4k
                ? messages.overseerr.alreadyAvailableNo4kUpgrade
                : messages.overseerr.alreadyAvailable;

        // Check current status
        if (mediaType === "tv" && requestedSeasonNumbers.length > 0) {
            const seasons = await overseerr.getTvSeasons(tmdbId, {is4k: separate4k});
            const seasonByNumber = new Map(
                seasons.map((season) => [season.seasonNumber, season])
            );

            const missingSeasons = requestedSeasonNumbers.filter(
                (seasonNumber) => !seasonByNumber.has(seasonNumber)
            );
            if (missingSeasons.length > 0) {
                const label = formatSeasonLabel(missingSeasons);
                return await interaction.editReply({
                    content: messages.overseerr.seasonNotFound(label),
                });
            }

            const availableSeasons = requestedSeasonNumbers.filter(
                (seasonNumber) => seasonByNumber.get(seasonNumber)?.available
            );
            if (availableSeasons.length > 0) {
                const label = formatSeasonLabel(availableSeasons);
                logger.info("Request blocked - season already available", {
                    tmdbId,
                    mediaType,
                    seasons: availableSeasons,
                    userId: interaction.user.id,
                });
                return await interaction.editReply({
                    content:
                        is4k && !separate4k
                            ? alreadyAvailableMessage
                            : messages.overseerr.seasonAlreadyAvailable(label),
                });
            }

            const requestedOrProcessingSeasons = requestedSeasonNumbers.filter((seasonNumber) => {
                const season = seasonByNumber.get(seasonNumber);
                return season?.requested || season?.processing;
            });
            if (requestedOrProcessingSeasons.length > 0) {
                const label = formatSeasonLabel(requestedOrProcessingSeasons);
                logger.info("Request blocked - season already requested", {
                    tmdbId,
                    mediaType,
                    seasons: requestedOrProcessingSeasons,
                    userId: interaction.user.id,
                });
                return await interaction.editReply({
                    content: messages.overseerr.seasonAlreadyRequested(label),
                });
            }
        } else {
            let available;
            let requested;

            if (mediaType === "tv") {
                // Seerr skips seasons that it already has, so only stop when none are left.
                // With no season list, let Seerr decide.
                const seasons = await overseerr.getTvSeasons(tmdbId, {is4k: separate4k});
                available =
                    seasons.length > 0 &&
                    seasons.every((season) => season.available && !season.partiallyAvailable);
                requested =
                    seasons.length > 0 &&
                    seasons.every((season) => season.available || season.requested || season.processing);
            } else {
                const status = await overseerr.getMovieStatus(tmdbId);
                available = separate4k
                    ? status.available4k && !status.partiallyAvailable4k
                    : status.available && !status.partiallyAvailable;
                requested = separate4k
                    ? status.requested4k || status.processing4k
                    : status.requested || status.processing;
            }

            logger.debug("Media status checked for request", {
                tmdbId,
                mediaType,
                available,
                requested,
                userId: interaction.user.id,
            });

            if (available) {
                logger.info("Request blocked - media already available", {
                    tmdbId,
                    mediaType,
                    userId: interaction.user.id,
                });
                return await interaction.editReply({
                    content: alreadyAvailableMessage,
                });
            }

            if (requested) {
                logger.info("Request blocked - media already requested", {
                    tmdbId,
                    mediaType,
                    userId: interaction.user.id,
                });
                return await interaction.editReply({
                    content: messages.overseerr.alreadyRequested,
                });
            }
        }

        const result =
            mediaType === "tv"
                ? await overseerr.createTvRequest(
                    tmdbId,
                    link.overseerr_user_id,
                    is4k,
                    null,
                    requestedSeasons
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
            const notificationTitle =
                mediaType === "tv" && requestedSeasonNumbers.length > 0
                    ? `${mediaTitle} - ${formatSeasonLabel(requestedSeasonNumbers)}`
                    : mediaTitle;

            if (result.requestId) {
                addPendingNotification(
                    interaction.user.id,
                    result.requestId,
                    tmdbId,
                    mediaType,
                    notificationTitle,
                    is4k
                );
            }

            await interaction.editReply({
                content:
                    mediaType === "tv" && requestedSeasonNumbers.length === 1
                        ? messages.overseerr.requestSuccessSeason(
                            mediaTitle,
                            requestedSeasonNumbers[0],
                            is4k
                        )
                        : mediaType === "tv" && requestedSeasonNumbers.length > 1
                            ? messages.overseerr.requestSuccessSeasons(
                                mediaTitle,
                                requestedSeasonNumbers.join(", "),
                                is4k
                            )
                        : messages.overseerr.requestSuccess(mediaTitle, is4k),
            });

            logger.info("Media request created from command", {
                mediaTitle,
                tmdbId,
                mediaType,
                discordUser: interaction.user.tag,
                is4k,
                seasons: requestedSeasonNumbers,
                requestId: result.requestId,
            });
            return;
        }

        if (result.alreadyRequested) {
            return await interaction.editReply({
                content: messages.overseerr.alreadyRequested,
            });
        }

        logger.error("Media request failed from command", {
            tmdbId,
            mediaType,
            userId: interaction.user.id,
            error: result.error,
            is4k,
        });

        await interaction.editReply({
            content: messages.overseerr.requestFailed(result.error),
        });
    },
};
