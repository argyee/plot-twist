/**
 * Tests for error replies and command permissions
 */

process.env.NODE_ENV = "test";

jest.mock("../src/commands/request", () => ({execute: jest.fn()}));
jest.mock("../src/commands/myrequests", () => ({
    ...jest.requireActual("../src/commands/myrequests"),
    handleCancelRequest: jest.fn(),
}));

const {InteractionContextType, PermissionFlagsBits} = require("discord.js");
const requestCommand = require("../src/commands/request");
const myRequestsCommand = require("../src/commands/myrequests");
const overseerrCommand = require("../src/commands/overseerr");
const messages = require("../src/messages");
const handleInteraction = require("../src/events/interactionCreate");
const {createInteraction} = require("./helpers");

const content = messages.errors.genericError;

describe("Interaction errors", () => {
    test("replaces the thinking state when a command fails", async () => {
        requestCommand.execute.mockImplementation(async (interaction) => {
            await interaction.deferReply();
            throw new Error("boom");
        });
        const interaction = createInteraction({isChatInputCommand: () => true, commandName: "request"});

        await handleInteraction({}, interaction);

        expect(interaction.editReply).toHaveBeenCalledWith({content});
    });

    test("replies when a command fails before it answers", async () => {
        requestCommand.execute.mockRejectedValue(new Error("boom"));
        const interaction = createInteraction({isChatInputCommand: () => true, commandName: "request"});

        await handleInteraction({}, interaction);

        expect(interaction.reply).toHaveBeenCalledWith({content, ephemeral: true});
    });

    test("keeps the list when a button fails", async () => {
        myRequestsCommand.handleCancelRequest.mockImplementation(async (interaction) => {
            await interaction.deferUpdate();
            throw new Error("boom");
        });
        const interaction = createInteraction({
            isButton: () => true,
            isMessageComponent: () => true,
            customId: "cancel_request_1_0",
        });

        await handleInteraction({}, interaction);

        expect(interaction.followUp).toHaveBeenCalledWith({content, ephemeral: true});
        expect(interaction.editReply).not.toHaveBeenCalled();
    });
});

describe("/overseerr permissions", () => {
    test("is limited to administrators, and to servers", () => {
        const command = overseerrCommand.data.toJSON();

        expect(command.default_member_permissions).toBe(PermissionFlagsBits.Administrator.toString());
        expect(command.contexts).toEqual([InteractionContextType.Guild]);
    });
});
