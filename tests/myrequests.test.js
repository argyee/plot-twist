/**
 * Tests for the /myrequests command
 */

process.env.NODE_ENV = "test";

jest.mock("../src/services/overseerr", () => ({
    getUserRequests: jest.fn(),
    getRequestById: jest.fn(),
    deleteRequest: jest.fn(),
    getMediaTitle: jest.fn(),
}));

const overseerr = require("../src/services/overseerr");
const db = require("../src/services/database");
const messages = require("../src/messages");
const {execute, handleCancelRequest} = require("../src/commands/myrequests");
const {createInteraction} = require("./helpers");

const request = (id, status, mediaStatus) => ({
    id,
    status,
    type: "movie",
    requestedBy: {id: 4},
    media: {title: `Movie ${id}`, status: mediaStatus},
});

const lastReply = (interaction) => interaction.editReply.mock.calls.at(-1)[0];
const buttonIds = (reply) =>
    reply.components.flatMap((row) => row.toJSON().components.map((c) => c.custom_id));

describe("/myrequests", () => {
    beforeAll(() => db.linkOverseerAccount("user-1", "4", "name", "name", "admin"));

    beforeEach(() => {
        jest.resetAllMocks();
        overseerr.deleteRequest.mockResolvedValue({success: true});
    });

    test("shows every state, and Cancel only for open requests", async () => {
        overseerr.getUserRequests.mockResolvedValue([
            request(1, 1, 2),
            request(2, 2, 3),
            request(3, 5, 5),
            request(4, 4, 1),
            request(5, 3, 1),
        ]);
        const interaction = createInteraction();

        await execute(interaction);

        const reply = lastReply(interaction);
        expect(reply.embeds[0].toJSON().fields.map((f) => f.name)).toEqual([
            messages.myRequests.pendingStatus(1),
            messages.myRequests.approvedStatus(1),
            messages.myRequests.availableStatus(1),
            messages.myRequests.failedStatus(1),
            messages.myRequests.declinedStatus(1),
        ]);
        expect(buttonIds(reply)).toEqual(["cancel_request_1_0", "cancel_request_2_0"]);
    });

    describe("cancelling", () => {
        const cancel = async (id) => {
            const interaction = createInteraction({customId: `cancel_request_${id}_0`});
            await handleCancelRequest(interaction);
            return lastReply(interaction).content;
        };

        beforeEach(() => overseerr.getUserRequests.mockResolvedValue([]));

        test("warns that an approved request may still be downloaded", async () => {
            overseerr.getRequestById.mockResolvedValue(request(2, 2, 3));

            expect(await cancel(2)).toBe(messages.overseerr.cancelSuccessApproved);
            expect(overseerr.deleteRequest).toHaveBeenCalledWith("2");
        });

        test.each([
            ["is already available", request(3, 5, 5)],
            ["belongs to someone else", {...request(3, 1, 2), requestedBy: {id: 9}}],
            ["no longer exists", null],
        ])("doesn't delete a request that %s", async (_, current) => {
            overseerr.getRequestById.mockResolvedValue(current);

            expect(await cancel(3)).toBe(messages.overseerr.cancelNotPossible);
            expect(overseerr.deleteRequest).not.toHaveBeenCalled();
        });
    });
});
