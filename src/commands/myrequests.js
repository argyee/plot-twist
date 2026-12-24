/**
 * My Requests Command Handler
 * Shows user's Overseerr requests with ability to cancel
 */

const {
    SlashCommandBuilder,
    EmbedBuilder,
    ChatInputCommandInteraction,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require("discord.js");
const overseerr = require("../services/overseerr");
const {
    getOverseerLink,
    removePendingNotification,
} = require("../services/database");
const messages = require("../messages");
const {getRequestState, isCancellable} = require("../utils/requestStatus");

const REQUESTS_PER_PAGE = 5;

// Sections of the list, in the order they are shown
const SECTIONS = [
    {state: "pending", heading: messages.myRequests.pendingStatus},
    {state: "approved", heading: messages.myRequests.approvedStatus},
    {state: "available", heading: messages.myRequests.availableStatus},
    {state: "failed", heading: messages.myRequests.failedStatus},
    {state: "declined", heading: messages.myRequests.declinedStatus},
];

const data = new SlashCommandBuilder()
    .setName("myrequests")
    .setDescription(messages.myRequests.commandDescription);

async function hydrateMissingTitles(items) {
    const titleCache = new Map();

    await Promise.all(
        items.map(async (requestItem) => {
            const media = requestItem.media || {};
            const existingTitle =
                media.title ||
                media.name ||
                requestItem.subject ||
                requestItem.title ||
                requestItem.mediaTitle;

            if (existingTitle) {
                return;
            }

            const rawMediaType =
                media.mediaType || requestItem.mediaType || requestItem.type || "movie";
            const normalizedType =
                String(rawMediaType).toLowerCase() === "tv" ||
                String(rawMediaType).toLowerCase() === "series"
                    ? "tv"
                    : "movie";
            const tmdbId = media.tmdbId || requestItem.mediaId;

            if (!tmdbId) {
                return;
            }

            const cacheKey = `${normalizedType}:${tmdbId}`;
            if (!titleCache.has(cacheKey)) {
                titleCache.set(
                    cacheKey,
                    await overseerr.getMediaTitle(normalizedType, tmdbId)
                );
            }

            const resolvedTitle = titleCache.get(cacheKey);
            if (resolvedTitle) {
                requestItem.media = {
                    ...media,
                    title: normalizedType === "movie" ? resolvedTitle : media.title,
                    name: normalizedType === "tv" ? resolvedTitle : media.name,
                    mediaType: normalizedType,
                    tmdbId,
                };
            }
        })
    );
}

function formatRequestLabel(requestItem) {
    const media = requestItem.media || {};
    const rawMediaType =
        media.mediaType || requestItem.mediaType || requestItem.type || "movie";
    const normalizedType = String(rawMediaType).toLowerCase();
    const mediaType =
        normalizedType === "tv" || normalizedType === "series"
            ? "Series"
            : "Movie";
    const title =
        media.title ||
        media.name ||
        requestItem.subject ||
        requestItem.title ||
        requestItem.mediaTitle ||
        null;
    const tmdbId = media.tmdbId || requestItem.mediaId || null;
    const displayTitle = title || (tmdbId ? `TMDB #${tmdbId}` : "Unknown");
    const is4k = requestItem.is4k ? " (4K)" : "";
    return `• **${requestItem.id}** - [${mediaType}] ${displayTitle}${is4k}`;
}

async function renderRequestsPage(interaction, page = 0, notice = null) {
    const link = getOverseerLink(interaction.user.id);
    if (!link) {
        return await interaction.editReply({
            content: messages.overseerr.notLinked,
            embeds: [],
            components: [],
        });
    }

    const requests = await overseerr.getUserRequests(link.overseerr_user_id);

    if (requests.length === 0) {
        return await interaction.editReply({
            content: notice || messages.overseerr.noRequests,
            embeds: [],
            components: [],
        });
    }

    const totalPages = Math.max(1, Math.ceil(requests.length / REQUESTS_PER_PAGE));
    const currentPage = Math.min(Math.max(page, 0), totalPages - 1);
    const startIndex = currentPage * REQUESTS_PER_PAGE;
    const endIndex = Math.min(startIndex + REQUESTS_PER_PAGE, requests.length);
    const pageItems = requests.slice(startIndex, endIndex);

    await hydrateMissingTitles(pageItems);

    const embed = new EmbedBuilder()
        .setTitle(messages.myRequests.title)
        .setColor(0x01d277)
        .setTimestamp()
        .setFooter({
            text: messages.myRequests.linkedAs(
                link.overseerr_username || link.plex_username
            ),
        });

    for (const {state, heading} of SECTIONS) {
        const items = pageItems.filter((r) => getRequestState(r) === state);
        if (items.length === 0) continue;

        const total = requests.filter((r) => getRequestState(r) === state).length;
        embed.addFields({
            name: heading(total),
            value: items.map(formatRequestLabel).join("\n"),
            inline: false,
        });
    }

    const descriptionLines = [];
    if (notice) {
        descriptionLines.push(notice);
    }
    descriptionLines.push(
        messages.myRequests.showingRange(startIndex + 1, endIndex, requests.length)
    );
    descriptionLines.push(messages.myRequests.pageIndicator(currentPage + 1, totalPages));
    descriptionLines.push(messages.myRequests.requestIdHint);
    embed.setDescription(descriptionLines.join("\n"));

    const components = [];
    const cancellableItems = pageItems.filter(isCancellable);
    if (cancellableItems.length > 0) {
        components.push(
            new ActionRowBuilder().addComponents(
                cancellableItems.map((r) =>
                    new ButtonBuilder()
                        .setCustomId(`cancel_request_${r.id}_${currentPage}`)
                        .setLabel(messages.myRequests.cancelButtonFor(r.id))
                        .setStyle(ButtonStyle.Danger)
                )
            )
        );
    }

    if (totalPages > 1) {
        components.push(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`myrequests_page_${currentPage - 1}`)
                    .setLabel(messages.myRequests.previousPage)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(currentPage === 0),
                new ButtonBuilder()
                    .setCustomId("myrequests_page_current")
                    .setLabel(messages.myRequests.pageIndicator(currentPage + 1, totalPages))
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(true),
                new ButtonBuilder()
                    .setCustomId(`myrequests_page_${currentPage + 1}`)
                    .setLabel(messages.myRequests.nextPage)
                    .setStyle(ButtonStyle.Secondary)
                    .setDisabled(currentPage >= totalPages - 1)
            )
        );
    }

    await interaction.editReply({
        content: null,
        embeds: [embed],
        components,
    });
}

/**
 * Handle /myrequests command
 * @param {ChatInputCommandInteraction} interaction - Discord command interaction
 */
async function execute(interaction) {
    await interaction.deferReply({ephemeral: true});

    await renderRequestsPage(interaction, 0);
}

/**
 * Handle page navigation button
 * @param {ButtonInteraction} interaction
 */
async function handlePageNavigation(interaction) {
    const pageValue = interaction.customId.split("_")[2];
    if (pageValue === "current") {
        return await interaction.deferUpdate();
    }

    const page = Number.parseInt(pageValue, 10);
    await interaction.deferUpdate();
    await renderRequestsPage(interaction, Number.isNaN(page) ? 0 : page);
}

/**
 * Handle cancel request button
 * @param {ButtonInteraction} interaction
 */
async function handleCancelRequest(interaction) {
    const [, , requestId, pageValue] = interaction.customId.split("_");
    const page = Number.parseInt(pageValue, 10);

    await interaction.deferUpdate();

    // The list may be old, so check the request again before deleting it
    const link = getOverseerLink(interaction.user.id);
    const request = await overseerr.getRequestById(requestId);
    const isOwner = !!link && String(request?.requestedBy?.id) === String(link.overseerr_user_id);

    if (!request || !isOwner || !isCancellable(request)) {
        return await renderRequestsPage(
            interaction,
            Number.isNaN(page) ? 0 : page,
            messages.overseerr.cancelNotPossible
        );
    }

    const result = await overseerr.deleteRequest(requestId);

    if (result.success) {
        removePendingNotification(requestId);
        await renderRequestsPage(
            interaction,
            Number.isNaN(page) ? 0 : page,
            getRequestState(request) === "approved"
                ? messages.overseerr.cancelSuccessApproved
                : messages.overseerr.cancelSuccess
        );
    } else {
        await interaction.editReply({
            content: messages.overseerr.cancelFailed(result.error),
            embeds: [],
            components: [],
        });
    }
}

module.exports = {data, execute, handleCancelRequest, handlePageNavigation};
