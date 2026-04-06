/**
 * Ready Event Handler
 * Fired when bot successfully connects to Discord
 */

const {ActivityType} = require("discord.js");
const {registerCommands} = require("../utils/commandRegistration");
const {logQualityProfileMappingConfig} = require("../services/overseerr");
const logger = require("../utils/logger");

/**
 * Handle bot ready event
 * @param {Client} client - Discord client instance
 */
module.exports = async (client) => {
    logger.success(`Bot is online as ${client.user.tag}`);
    logQualityProfileMappingConfig();
    await registerCommands(client);

    client.user.setPresence({
        activities: [{name: "Plex Requests", type: ActivityType.Custom}],
        status: "online",
    });
};
