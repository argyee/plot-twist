/**
 * Command Registration Utility
 * Registers slash commands with Discord
 */

const {REST, Routes} = require("discord.js");
const overseerrCommand = require("../commands/overseerr");
const myRequestsCommand = require("../commands/myrequests");
const requestCommand = require("../commands/request");
const logger = require("./logger");

/**
 * Register slash commands with Discord
 * @param {Client} client - Discord client instance
 */
async function registerCommands(client) {
    const commands = [
        overseerrCommand.data.toJSON(),
        myRequestsCommand.data.toJSON(),
        requestCommand.data.toJSON(),
    ];

    const rest = new REST({version: "10"}).setToken(process.env.DISCORD_TOKEN);

    try {
        logger.info("Registering slash commands...");

        await rest.put(Routes.applicationCommands(client.user.id), {
            body: commands,
        });

        logger.success("Slash commands registered successfully");
    } catch (error) {
        logger.error("Error registering commands", {error: error.message});
    }
}

module.exports = {registerCommands};
