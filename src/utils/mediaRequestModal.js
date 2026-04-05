/**
 * Modal Builder Utility
 */

const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
} = require("discord.js");
const messages = require("../messages");

/**
 * Build request modal for quality selection.
 * customId format: request_modal_{type}_{tmdbId}  (type = 'movie' | 'tv')
 *
 * @param {string} tmdbId - TMDB ID
 * @param {'movie'|'tv'} type - Media type
 * @param {string|null} title - Title shown in modal header (optional)
 * @returns {ModalBuilder}
 */
function buildRequestModal(tmdbId, type, title = null) {
    const customId = `request_modal_${type}_${tmdbId}`;

    const modal = new ModalBuilder()
        .setCustomId(customId)
        .setTitle(title ? messages.request.modalTitleWith(title) : messages.request.modalTitle);

    const qualityInput = new TextInputBuilder()
        .setCustomId("quality")
        .setLabel(messages.request.qualityLabel)
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(messages.request.qualityPlaceholder)
        .setRequired(false)
        .setMaxLength(3);

    const row = new ActionRowBuilder().addComponents(qualityInput);
    modal.addComponents(row);

    return modal;
}

module.exports = {buildRequestModal};
