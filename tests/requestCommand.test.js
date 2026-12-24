/**
 * Tests for the /request command
 */

process.env.NODE_ENV = "test";

jest.mock("../src/services/overseerr", () => ({
    isConfigured: jest.fn(),
    usesQualityProfileMapping: jest.fn(),
    getMovieStatus: jest.fn(),
    getTvSeasons: jest.fn(),
    getMediaTitle: jest.fn(),
    createMovieRequest: jest.fn(),
    createTvRequest: jest.fn(),
}));

const overseerr = require("../src/services/overseerr");
const db = require("../src/services/database");
const messages = require("../src/messages").overseerr;
const {execute} = require("../src/commands/request");
const {createInteraction} = require("./helpers");

const free = {available: false, partiallyAvailable: false, requested: false, processing: false};
const season = (seasonNumber, state = {}) => ({seasonNumber, ...free, ...state});

async function run(subcommand, options) {
    const interaction = createInteraction({subcommand, options});
    await execute(interaction);
    return interaction.editReply.mock.calls[0][0].content;
}

describe("/request", () => {
    beforeAll(() => db.linkOverseerAccount("user-1", "4", "name", "name", "admin"));

    beforeEach(() => {
        jest.resetAllMocks();
        overseerr.isConfigured.mockReturnValue(true);
        overseerr.usesQualityProfileMapping.mockReturnValue(true);
        overseerr.getMediaTitle.mockResolvedValue("Title");
        overseerr.createMovieRequest.mockResolvedValue({success: true, requestId: 1, request: {}});
        overseerr.createTvRequest.mockResolvedValue({success: true, requestId: 2, request: {}});
    });

    test.each([["Dune"], ["Mission: Impossible"], ["1917"], ["movie:../settings/main"], ["tv:1396"]])(
        "asks to pick a title when the value is %s",
        async (title) => {
            expect(await run("movie", {title})).toBe(messages.titleNotSelected);
            expect(overseerr.getMovieStatus).not.toHaveBeenCalled();
            expect(overseerr.createMovieRequest).not.toHaveBeenCalled();
        }
    );

    test("requests a movie", async () => {
        overseerr.getMovieStatus.mockResolvedValue(free);

        expect(await run("movie", {title: "movie:550"})).toBe(messages.requestSuccess("Title", false));
        expect(overseerr.createMovieRequest).toHaveBeenCalledWith("550", "4", false);
    });

    describe("4K when 1080p is available", () => {
        const status = {...free, available: true, available4k: false, requested4k: false};

        test("explains that an upgrade isn't possible with profile mapping", async () => {
            overseerr.getMovieStatus.mockResolvedValue(status);

            expect(await run("movie", {title: "movie:550", quality: "4k"})).toBe(
                messages.alreadyAvailableNo4kUpgrade
            );
            expect(overseerr.createMovieRequest).not.toHaveBeenCalled();
        });

        test("requests it when 4K has its own server", async () => {
            overseerr.usesQualityProfileMapping.mockReturnValue(false);
            overseerr.getMovieStatus.mockResolvedValue(status);

            await run("movie", {title: "movie:550", quality: "4k"});

            expect(overseerr.createMovieRequest).toHaveBeenCalledWith("550", "4", true);
        });
    });

    describe("all seasons", () => {
        const all = {title: "tv:1396", season: "all"};

        test("requests the rest while one season is processing", async () => {
            overseerr.getTvSeasons.mockResolvedValue([
                season(1, {requested: true, processing: true}),
                season(2),
            ]);

            expect(await run("series", all)).toBe(messages.requestSuccess("Title", false));
            expect(overseerr.createTvRequest).toHaveBeenCalledWith("1396", "4", false, null, "all");
        });

        test("says available when every season is", async () => {
            overseerr.getTvSeasons.mockResolvedValue([season(1, {available: true})]);

            expect(await run("series", all)).toBe(messages.alreadyAvailable);
        });

        test("says requested when no season is left", async () => {
            overseerr.getTvSeasons.mockResolvedValue([
                season(1, {available: true}),
                season(2, {requested: true}),
            ]);

            expect(await run("series", all)).toBe(messages.alreadyRequested);
            expect(overseerr.createTvRequest).not.toHaveBeenCalled();
        });

        test("lets Seerr decide when the season list can't be loaded", async () => {
            overseerr.getTvSeasons.mockResolvedValue([]);
            overseerr.createTvRequest.mockResolvedValue({
                success: false,
                alreadyRequested: true,
                error: "No seasons available to request",
            });

            expect(await run("series", all)).toBe(messages.alreadyRequested);
        });
    });
});
