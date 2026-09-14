/**
 * Tests for autocomplete handler
 */

jest.mock("../src/services/overseerr", () => ({
    search: jest.fn(),
    getTvSeasons: jest.fn(),
    getTvDetails: jest.fn().mockResolvedValue(null),
}));

jest.mock("../src/utils/logger", () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
}));

const overseerr = require("../src/services/overseerr");
const handleAutocomplete = require("../src/handlers/autocomplete");

describe("Autocomplete handler", () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test("returns title choices with partial availability badge", async () => {
        overseerr.search.mockResolvedValue([
            {
                id: 1396,
                mediaType: "tv",
                name: "Breaking Bad",
                firstAirDate: "2008-01-20",
                mediaInfo: {status: 4},
            },
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "title", value: "bre"}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(overseerr.search).toHaveBeenCalledWith("bre", "tv");
        expect(respond).toHaveBeenCalledWith([
            {
                name: "🟠 Partially Available · Breaking Bad (2008)",
                value: "tv:1396",
            },
        ]);
    });

    test("returns partial badge when status is a string", async () => {
        overseerr.search.mockResolvedValue([
            {
                id: 1396,
                mediaType: "tv",
                name: "Breaking Bad",
                firstAirDate: "2008-01-20",
                mediaInfo: {status: "4"},
            },
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "title", value: "bre"}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(respond).toHaveBeenCalledWith([
            {
                name: "🟠 Partially Available · Breaking Bad (2008)",
                value: "tv:1396",
            },
        ]);
    });

    test("returns partial badge when boolean partial flag is present", async () => {
        overseerr.search.mockResolvedValue([
            {
                id: 1396,
                mediaType: "tv",
                name: "Breaking Bad",
                firstAirDate: "2008-01-20",
                mediaInfo: {available: true, partiallyAvailable: true},
            },
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "title", value: "bre"}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation(() => null),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(respond).toHaveBeenCalledWith([
            {
                name: "🟠 Partially Available · Breaking Bad (2008)",
                value: "tv:1396",
            },
        ]);
    });

    test("returns placeholder for season autocomplete when title is missing", async () => {
        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "season", value: ""}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    if (key === "title") return null;
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(respond).toHaveBeenCalledWith([
            {name: "Select a title first", value: "_"},
        ]);
    });

    test("returns season choices from Overseerr tv seasons", async () => {
        overseerr.getTvSeasons.mockResolvedValue([
            {seasonNumber: 1, status: 5},
            {seasonNumber: 2, status: 4},
            {seasonNumber: 3, status: 2},
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "season", value: ""}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    if (key === "title") return "tv:1396";
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(overseerr.getTvSeasons).toHaveBeenCalledWith("1396");
        expect(respond).toHaveBeenCalledWith([
            {name: "All Seasons", value: "all"},
            {name: "🟢 Available · Season 1", value: "1"},
            {name: "🟠 Partially Available · Season 2", value: "2"},
            {name: "🟡 Requested/Processing · Season 3", value: "3"},
        ]);
    });

    test("shows green icon for seasons marked available by boolean flag", async () => {
        overseerr.getTvSeasons.mockResolvedValue([
            {seasonNumber: 1, status: 0, available: true},
            {seasonNumber: 2, status: 0, partiallyAvailable: true, available: true},
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "season", value: ""}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    if (key === "title") return "tv:1396";
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(respond).toHaveBeenCalledWith([
            {name: "All Seasons", value: "all"},
            {name: "🟢 Available · Season 1", value: "1"},
            {name: "🟠 Partially Available · Season 2", value: "2"},
        ]);
    });

    test("returns a multi-season choice for comma separated input", async () => {
        overseerr.getTvSeasons.mockResolvedValue([
            {seasonNumber: 1, status: 5},
            {seasonNumber: 2, status: 0},
            {seasonNumber: 3, status: 0},
            {seasonNumber: 5, status: 0},
            {seasonNumber: 6, status: 0},
        ]);

        const respond = jest.fn().mockResolvedValue(undefined);
        const interaction = {
            user: {id: "u1"},
            options: {
                getFocused: jest.fn().mockReturnValue({name: "season", value: "1,5,6"}),
                getSubcommand: jest.fn().mockReturnValue("series"),
                getString: jest.fn().mockImplementation((key) => {
                    if (key === "type") return "series";
                    if (key === "title") return "tv:1396";
                    return null;
                }),
            },
            respond,
        };

        await handleAutocomplete(interaction);

        expect(respond).toHaveBeenCalledWith(expect.arrayContaining([
            {name: "Seasons 1, 5, 6", value: "1,5,6"},
        ]));
    });
});
