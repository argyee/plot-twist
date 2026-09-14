/**
 * Autocomplete Handler
 * Uses Overseerr unified search so availability is included in each result
 * without extra API calls.
 *
 * value format: "{type}:{tmdbId}"  e.g. "movie:550" or "tv:1396"
 * name format:  "🟢 Available · Breaking Bad (2008)"
 *               "🟡 Requested/Processing · Dune (2021)"
 *               "Inception (2010)"
 */

const overseerr = require("../services/overseerr");
const logger = require("../utils/logger");

/**
 * Return a short availability badge string based on mediaInfo status
 * @param {Object|null} mediaInfo
 * @returns {string}
 */
function availabilityBadge(mediaInfo) {
    if (mediaInfo?.partiallyAvailable) return "🟠 Partially Available · ";
    if (mediaInfo?.available) return "🟢 Available · ";
    if (mediaInfo?.requested || mediaInfo?.processing) return "🟡 Requested/Processing · ";

    const status = Number.parseInt(mediaInfo?.status, 10) || 0;
    if (status === 5) return "🟢 Available · ";
    if (status === 4) return "🟠 Partially Available · ";
    if (status === 2 || status === 3) return "🟡 Requested/Processing · ";
    return "";
}

function seasonBadge(season) {
    if (season?.partiallyAvailable) return "🟠 Partially Available · ";
    if (season?.available) return "🟢 Available · ";
    if (season?.requested || season?.processing) return "🟡 Requested/Processing · ";

    const normalizedStatus = Number.parseInt(season?.status, 10) || 0;
    if (normalizedStatus === 5) return "🟢 Available · ";
    if (normalizedStatus === 4) return "🟠 Partially Available · ";
    if (normalizedStatus === 2 || normalizedStatus === 3) return "🟡 Requested/Processing · ";
    return "";
}

function parseSeasonListInput(value) {
    const tokens = (value || "")
        .split(/[,\s]+/)
        .map((token) => token.trim())
        .filter(Boolean);

    if (tokens.length === 0) {
        return null;
    }

    const seasonNumbers = [];
    for (const token of tokens) {
        const parsed = Number.parseInt(token, 10);
        if (!Number.isInteger(parsed) || parsed < 1) {
            return null;
        }
        if (!seasonNumbers.includes(parsed)) {
            seasonNumbers.push(parsed);
        }
    }

    seasonNumbers.sort((a, b) => a - b);
    return seasonNumbers;
}

const AUTOCOMPLETE_TIMEOUT_MS = 2700;

function withTimeout(promise, ms, fallback) {
    let timer;
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
        clearTimeout(timer);
    });
}

/**
 * Handle autocomplete for /request title option
 * @param {import('discord.js').AutocompleteInteraction} interaction
 */
async function handleAutocomplete(interaction) {
    try {
        const focusedOption = interaction.options.getFocused(true);
        const focusedValue = (focusedOption?.value || "").toString();
        const normalizedQuery = focusedValue.trim();
        const subcommand = interaction.options.getSubcommand(false);
        const typeOption = subcommand || interaction.options.getString("type") || "all";
        const selectedTitle = interaction.options.getString("title");

        if (focusedOption?.name === "season") {
            if (typeOption !== "series") {
                await interaction.respond([]);
                return;
            }

            if (!selectedTitle || !selectedTitle.includes(":")) {
                await interaction.respond([
                    {name: "Select a title first", value: "_"},
                ]);
                return;
            }

            const [valueType, valueId] = selectedTitle.split(":");
            if (valueType !== "tv" || !valueId) {
                await interaction.respond([
                    {name: "Select a series title first", value: "_"},
                ]);
                return;
            }

            const normalizedSeasonQuery = normalizedQuery.toLowerCase();
            const seasons = await withTimeout(
                overseerr.getTvSeasons(valueId),
                AUTOCOMPLETE_TIMEOUT_MS,
                []
            );
            const filteredSeasons = seasons.filter((season) => {
                if (!normalizedSeasonQuery) {
                    return true;
                }
                const seasonText = `season ${season.seasonNumber}`;
                return (
                    season.seasonNumber.toString().includes(normalizedSeasonQuery) ||
                    seasonText.includes(normalizedSeasonQuery)
                );
            });

            const seasonChoices = filteredSeasons.slice(0, 24).map((season) => ({
                name: `${seasonBadge(season)}Season ${season.seasonNumber}`,
                value: season.seasonNumber.toString(),
            }));

            const allSeasonsChoice = {
                name: "All Seasons",
                value: "all",
            };

            const shouldIncludeAll =
                !normalizedSeasonQuery || "all seasons".includes(normalizedSeasonQuery);
            const baseChoices = shouldIncludeAll
                ? [allSeasonsChoice, ...seasonChoices]
                : seasonChoices;

            const multiSeasonInput =
                normalizedSeasonQuery.includes(",") || normalizedSeasonQuery.includes(" ")
                    ? parseSeasonListInput(normalizedSeasonQuery)
                    : null;
            const multiSeasonChoice = multiSeasonInput
                ? [{
                    name: `Seasons ${multiSeasonInput.join(", ")}`,
                    value: multiSeasonInput.join(","),
                }]
                : [];

            const responseChoices = [...multiSeasonChoice, ...baseChoices];

            await interaction.respond(responseChoices.slice(0, 25));
            return;
        }

        if (focusedOption?.name !== "title") {
            await interaction.respond([]);
            return;
        }

        if (normalizedQuery.length < 3) {
            await interaction.respond([]);
            return;
        }

        logger.debug("Autocomplete request", {
            query: normalizedQuery,
            type: typeOption,
            userId: interaction.user.id,
        });

        // Overseerr search returns results with mediaInfo (availability) inline
        const overseerrType = typeOption === "series" ? "tv" : typeOption;
        const results = await withTimeout(
            overseerr.search(normalizedQuery, overseerrType),
            AUTOCOMPLETE_TIMEOUT_MS,
            []
        );

        const choices = results.slice(0, 25).map((item) => {
            const isMovie = item.mediaType === "movie";
            const title = isMovie ? item.title : item.name;
            const year = isMovie
                ? item.releaseDate?.slice(0, 4)
                : item.firstAirDate?.slice(0, 4);
            const badge = availabilityBadge(item.mediaInfo);
            const type = isMovie ? "movie" : "tv";

            return {
                name: `${badge}${title}${year ? ` (${year})` : ""}`.slice(0, 100),
                value: `${type}:${item.id}`,
            };
        });

        logger.debug("Autocomplete response", {
            query: normalizedQuery,
            resultsCount: choices.length,
            userId: interaction.user.id,
        });

        // Pre-warm TV details cache in background for top results so season selection is instant
        results.slice(0, 5).forEach((item) => {
            const isTv = item.mediaType === "tv" || typeOption === "series";
            if (isTv && item.id && typeof overseerr.getTvDetails === "function") {
                overseerr.getTvDetails(item.id).catch(() => {});
            }
        });

        await interaction.respond(choices);
    } catch (error) {
        logger.error("Autocomplete error", {
            error: error.message,
            userId: interaction.user.id,
        });
        try {
            await interaction.respond([]);
        } catch (_) { /* interaction expired */ }
    }
}

module.exports = handleAutocomplete;
