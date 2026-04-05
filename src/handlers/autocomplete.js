/**
 * Autocomplete Handler
 * Uses Overseerr unified search so availability is included in each result
 * without extra API calls.
 *
 * value format: "{type}:{tmdbId}"  e.g. "movie:550" or "tv:1396"
 * name format:  "[🟢] Breaking Bad (2008)" / "[🟡] Dune (2021)" / "Inception (2010)"
 */

const overseerr = require("../services/overseerr");
const logger = require("../utils/logger");

/**
 * Return a short availability badge string based on mediaInfo status
 * @param {Object|null} mediaInfo
 * @returns {string}
 */
function availabilityBadge(mediaInfo) {
    const status = mediaInfo?.status || 0;
    if (status === 4 || status === 5) return "🟢 ";   // Available
    if (status === 2 || status === 3) return "🟡 ";   // Pending / Processing
    return "";
}

/**
 * Handle autocomplete for /request title option
 * @param {import('discord.js').AutocompleteInteraction} interaction
 */
async function handleAutocomplete(interaction) {
    try {
        const focusedValue = interaction.options.getFocused();
        const normalizedQuery = focusedValue.trim();
        const typeOption = interaction.options.getString("type") || "all";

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
        const results = await overseerr.search(normalizedQuery, overseerrType);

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
