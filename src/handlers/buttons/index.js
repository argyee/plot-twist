/**
 * Button Interaction Router
 */

const {
    handleCancelRequest,
    handlePageNavigation,
} = require("../../commands/myrequests");
const messages = require("../../messages");
const logger = require("../../utils/logger");

async function handleButtonInteraction(interaction) {
    const customId = interaction.customId;

    logger.debug("Button interaction received", {
        customId,
        userId: interaction.user.id,
        user: interaction.user.tag,
    });

    try {
        if (customId.startsWith("cancel_request_")) {
            await handleCancelRequest(interaction);
        } else if (customId.startsWith("myrequests_page_")) {
            await handlePageNavigation(interaction);
        } else {
            logger.warn("Unknown button interaction", {
                customId,
                userId: interaction.user.id,
            });
        }
    } catch (error) {
        logger.error("Error handling button interaction", {
            error: error.message,
            customId,
            userId: interaction.user.id,
        });
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({
                content: messages.errors.genericError,
                ephemeral: true,
            });
        }
    }
}

module.exports = handleButtonInteraction;
