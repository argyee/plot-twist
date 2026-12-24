const messages = require("../messages");
const logger = require("./logger");

/**
 * Tell the user that something went wrong, whatever state the interaction is in.
 * Never throws, so it is safe to call from a catch block.
 * @param {Interaction} interaction - Discord interaction
 */
async function replyWithError(interaction) {
    // Autocomplete interactions can't show a message
    if (!interaction.isRepliable()) return;

    const content = messages.errors.genericError;

    try {
        if (interaction.replied || (interaction.deferred && interaction.isMessageComponent())) {
            // Keep the message that is already there, such as the /myrequests list
            await interaction.followUp({content, ephemeral: true});
        } else if (interaction.deferred) {
            await interaction.editReply({content});
        } else {
            await interaction.reply({content, ephemeral: true});
        }
    } catch (error) {
        logger.error("Failed to send error reply", {error: error.message});
    }
}

module.exports = {replyWithError};
