/**
 * Fake Discord interaction for command and handler tests
 */
function createInteraction({options = {}, subcommand = null, ...overrides} = {}) {
    const interaction = {
        user: {id: "user-1", tag: "user#1"},
        deferred: false,
        replied: false,
        options: {
            getSubcommand: () => subcommand,
            getString: (name) => options[name] ?? null,
        },
        isAutocomplete: () => false,
        isChatInputCommand: () => false,
        isButton: () => false,
        isModalSubmit: () => false,
        isMessageComponent: () => false,
        isRepliable: () => true,
        deferReply: jest.fn(async () => {
            interaction.deferred = true;
        }),
        deferUpdate: jest.fn(async () => {
            interaction.deferred = true;
        }),
        editReply: jest.fn(async () => {
            interaction.replied = true;
        }),
        reply: jest.fn(async () => {
            interaction.replied = true;
        }),
        followUp: jest.fn(async () => {}),
        ...overrides,
    };
    return interaction;
}

module.exports = {createInteraction};
