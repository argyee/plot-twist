/**
 * Tests for overseerr.js service
 * Tests core Overseerr API integration functions
 */

// Mock dotenv to prevent loading real .env file
jest.mock("dotenv", () => ({
    config: jest.fn(),
}));

// Set mock environment variables BEFORE requiring overseerr
process.env.OVERSEERR_URL = "http://localhost:5055";
process.env.OVERSEERR_API_KEY = "test-api-key";

// Mock axios before requiring overseerr
jest.mock("axios");
const axios = require("axios");

// Create a mock axios instance that will be used for all tests
const mockAxiosInstance = {
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
};

// Mock axios.create to return our mock instance
axios.create.mockReturnValue(mockAxiosInstance);

// Now require overseerr AFTER setting up mocks
const overseerr = require("../src/services/overseerr");

describe("Overseerr Service", () => {
    beforeEach(() => {
        // Clear all mocks and cache before each test
        overseerr.clearCache();
        jest.clearAllMocks();
    });

    describe("isConfigured", () => {
        test("should return true when Overseerr is configured", () => {
            expect(overseerr.isConfigured()).toBe(true);
        });

        test("should return false when URL is missing", () => {
            const originalUrl = process.env.OVERSEERR_URL;
            delete process.env.OVERSEERR_URL;

            // Need to re-require to pick up environment change
            jest.resetModules();
            const overseerrUnconfigured = require("../src/services/overseerr");

            expect(overseerrUnconfigured.isConfigured()).toBe(false);

            // Restore
            process.env.OVERSEERR_URL = originalUrl;
        });
    });

    describe("getMovieStatus", () => {
        test("should return available=true for status 5 (AVAILABLE)", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 5,
                        status4k: 0,
                    },
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/movie/550");
            expect(result.available).toBe(true);
            expect(result.requested).toBe(false);
            expect(result.processing).toBe(false);
        });

        test("should return available=true for status 4 (PARTIALLY_AVAILABLE)", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 4,
                        status4k: 0,
                    },
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(result.available).toBe(true);
            expect(result.requested).toBe(false);
            expect(result.partiallyAvailable).toBe(true);
            expect(result.processing).toBe(false);
        });

        test("should return requested=true for status 2 (PENDING)", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 2,
                        status4k: 0,
                    },
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(result.available).toBe(false);
            expect(result.requested).toBe(true);
            expect(result.processing).toBe(false);
        });

        test("should return processing=true for status 3 (PROCESSING)", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 3,
                        status4k: 0,
                    },
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(result.available).toBe(false);
            // Status 3 is both requested and processing (status >= 2 && status < 4)
            expect(result.requested).toBe(true);
            expect(result.processing).toBe(true);
        });

        test("should handle 4K status separately", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 4,
                        status4k: 5,
                    },
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(result.available).toBe(true);
            expect(result.available4k).toBe(true);
        });

        test("should return false for all statuses on 404 error", async () => {
            mockAxiosInstance.get.mockRejectedValue({
                response: {status: 404},
            });

            const result = await overseerr.getMovieStatus("999");

            expect(result.available).toBe(false);
            expect(result.requested).toBe(false);
            expect(result.processing).toBe(false);
        });

        test("should return false for all statuses on API error", async () => {
            mockAxiosInstance.get.mockRejectedValue(new Error("Network error"));

            const result = await overseerr.getMovieStatus("550");

            expect(result.available).toBe(false);
            expect(result.requested).toBe(false);
            expect(result.processing).toBe(false);
        });

        test("should include mediaInfo in response", async () => {
            const mockMediaInfo = {
                status: 4,
                status4k: 0,
                downloadStatus: [],
            };

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: mockMediaInfo,
                },
            });

            const result = await overseerr.getMovieStatus("550");

            expect(result.mediaInfo).toEqual(mockMediaInfo);
        });
    });

    describe("search", () => {
        test("returns filtered movie results", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: [
                        {id: 1, mediaType: "movie", title: "Fight Club"},
                        {id: 2, mediaType: "tv", name: "Breaking Bad"},
                        {id: 3, mediaType: "person", name: "Actor"},
                    ],
                },
            });

            const result = await overseerr.search("fight", "movie");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/search?query=fight");
            expect(result).toHaveLength(1);
            expect(result[0].mediaType).toBe("movie");
        });
    });

    describe("search query encoding", () => {
        test.each([
            ["Mamma Mia!", "Mamma%20Mia%21"],
            ["(500) Days of Summer", "%28500%29%20Days%20of%20Summer"],
            ["Ocean's *", "Ocean%27s%20%2A"],
        ])("encodes reserved characters in %s", async (query, encoded) => {
            mockAxiosInstance.get.mockResolvedValue({data: {results: []}});

            await overseerr.search(query, "movie");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith(`/api/v1/search?query=${encoded}`);
        });
    });

    describe("getTvStatus", () => {
        test("returns available=true for tv status 5", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 5,
                        status4k: 0,
                    },
                },
            });

            const result = await overseerr.getTvStatus("1396");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/tv/1396");
            expect(result.available).toBe(true);
            expect(result.requested).toBe(false);
        });
    });

    describe("getTvSeasons", () => {
        test("returns normalized seasons sorted by season number", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    seasons: [
                        {seasonNumber: 3, status: 2},
                        {seasonNumber: 1, status: 5},
                        {seasonNumber: 2, status: 4},
                        {seasonNumber: 0, status: 4},
                    ],
                },
            });

            const result = await overseerr.getTvSeasons("1396");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/tv/1396");
            expect(result).toEqual([
                {
                    seasonNumber: 1,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 2,
                    status: 4,
                    available: true,
                    partiallyAvailable: true,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 3,
                    status: 2,
                    available: false,
                    partiallyAvailable: false,
                    requested: true,
                    processing: false,
                },
            ]);
        });

        test("returns empty array when tv details are missing", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {},
            });

            const result = await overseerr.getTvSeasons("1396");
            expect(result).toEqual([]);
        });

        test("infers available season status from availability flags", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    seasons: [
                        {seasonNumber: 1, available: true},
                        {seasonNumber: 2, mediaInfo: {partiallyAvailable: true}},
                    ],
                },
            });

            const result = await overseerr.getTvSeasons("1396");

            expect(result).toEqual([
                {
                    seasonNumber: 1,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 2,
                    status: 4,
                    available: true,
                    partiallyAvailable: true,
                    requested: false,
                    processing: false,
                },
            ]);
        });

        test("supports string enum statuses from Overseerr season payload", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    seasons: [
                        {seasonNumber: 1, mediaInfo: {status: "AVAILABLE"}},
                        {seasonNumber: 2, mediaInfo: {status: "PARTIALLY_AVAILABLE"}},
                    ],
                },
            });

            const result = await overseerr.getTvSeasons("1396");

            expect(result).toEqual([
                {
                    seasonNumber: 1,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 2,
                    status: 4,
                    available: true,
                    partiallyAvailable: true,
                    requested: false,
                    processing: false,
                },
            ]);
        });

        test("reads season statuses from mediaInfo.seasons fallback", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        seasons: [
                            {seasonNumber: 1, status: 5},
                            {seasonNumber: 4, status: 4},
                        ],
                    },
                    seasons: [
                        {seasonNumber: 1, mediaInfo: null},
                        {seasonNumber: 4, mediaInfo: null},
                        {seasonNumber: 5, mediaInfo: null},
                    ],
                },
            });

            const result = await overseerr.getTvSeasons("95557");

            expect(result).toEqual([
                {
                    seasonNumber: 1,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 4,
                    status: 4,
                    available: true,
                    partiallyAvailable: true,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 5,
                    status: 0,
                    available: false,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
            ]);
        });

        test("marks seasons from active mediaInfo.requests as requested", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    mediaInfo: {
                        status: 4,
                        seasons: [
                            { seasonNumber: 1, status: 5 },
                            { seasonNumber: 2, status: 5 },
                            { seasonNumber: 3, status: 5 },
                            { seasonNumber: 4, status: 1 },
                        ],
                        requests: [
                            {
                                id: 276,
                                status: 2,
                                seasons: [
                                    { seasonNumber: 4, status: 2 },
                                ],
                            },
                        ],
                    },
                    seasons: [
                        { seasonNumber: 1 },
                        { seasonNumber: 2 },
                        { seasonNumber: 3 },
                        { seasonNumber: 4 },
                    ],
                },
            });

            const result = await overseerr.getTvSeasons("108978");

            expect(result).toEqual([
                {
                    seasonNumber: 1,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 2,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 3,
                    status: 5,
                    available: true,
                    partiallyAvailable: false,
                    requested: false,
                    processing: false,
                },
                {
                    seasonNumber: 4,
                    status: 2,
                    available: false,
                    partiallyAvailable: false,
                    requested: true,
                    processing: false,
                },
            ]);
        });
    });

    describe("getTvSeasons with old and failed requests", () => {
        const mockShow = (seasonStatus, request, extra = {}) =>
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    seasons: [{seasonNumber: 1}],
                    mediaInfo: {
                        seasons: [{seasonNumber: 1, status: seasonStatus, ...extra}],
                        requests: [request],
                    },
                },
            });

        test("a deleted season with a completed request can be requested again", async () => {
            mockShow(7, {status: 5, seasons: [{seasonNumber: 1, status: 5}]});

            const [season] = await overseerr.getTvSeasons("1");

            expect(season).toMatchObject({available: false, requested: false, processing: false});
        });

        test("a deleted season with a new request counts as requested", async () => {
            mockShow(7, {status: 2, seasons: [{seasonNumber: 1, status: 2}]});

            const [season] = await overseerr.getTvSeasons("1");

            expect(season).toMatchObject({status: 2, available: false, requested: true});
        });

        test("a failed request doesn't make a season available", async () => {
            mockShow(1, {status: 4, seasons: [{seasonNumber: 1, status: 4}]});

            const [season] = await overseerr.getTvSeasons("1");

            expect(season).toMatchObject({available: false, requested: true});
        });

        test("a declined request doesn't block a season", async () => {
            mockShow(1, {status: 3, seasons: [{seasonNumber: 1, status: 3}]});

            const [season] = await overseerr.getTvSeasons("1");

            expect(season).toMatchObject({available: false, requested: false});
        });

        test("reads the separate 4K status when asked", async () => {
            mockShow(5, {status: 5, seasons: []}, {status4k: 1});

            const [season] = await overseerr.getTvSeasons("1", {is4k: true});

            expect(season).toMatchObject({available: false, requested: false});
        });
    });

    describe("getMediaTitle", () => {
        test("returns movie title from movie endpoint", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    title: "Companion",
                },
            });

            const result = await overseerr.getMediaTitle("movie", "1054867");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/movie/1054867");
            expect(result).toBe("Companion");
        });
    });

    describe("createMovieRequest", () => {
        test("should create a movie request successfully", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 123,
                    mediaId: 550,
                    is4k: false,
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "movie",
                mediaId: 550,
                is4k: false,
                userId: 10,
            });
            expect(result.success).toBe(true);
            expect(result.requestId).toBe(123);
        });

        test("should create a 4K movie request", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 124,
                    mediaId: 550,
                    is4k: true,
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", true);

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "movie",
                mediaId: 550,
                is4k: true,
                userId: 10,
            });
            expect(result.success).toBe(true);
        });

        test("should use selected profile override when provided", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 125,
                    mediaId: 550,
                    is4k: false,
                    profileId: 7,
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", true, "7");

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "movie",
                mediaId: 550,
                is4k: false,
                profileId: 7,
                userId: 10,
            });
            expect(result.success).toBe(true);
        });

        test("should handle duplicate request error (409)", async () => {
            mockAxiosInstance.post.mockRejectedValue({
                response: {
                    status: 409,
                    data: {},
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(result.success).toBe(false);
            expect(result.error).toBe("This movie has already been requested");
        });

        test("should handle permission error (403)", async () => {
            mockAxiosInstance.post.mockRejectedValue({
                response: {
                    status: 403,
                    data: {},
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(result.success).toBe(false);
            expect(result.error).toBe("You don't have permission to request movies");
        });

        test("should handle quota exceeded error (429)", async () => {
            mockAxiosInstance.post.mockRejectedValue({
                response: {
                    status: 429,
                    data: {},
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(result.success).toBe(false);
            expect(result.error).toBe("You've reached your request quota");
        });

        test("should handle API error message", async () => {
            mockAxiosInstance.post.mockRejectedValue({
                response: {
                    status: 500,
                    data: {
                        message: "Custom error from Overseerr",
                    },
                },
            });

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(result.success).toBe(false);
            expect(result.error).toBe("Custom error from Overseerr");
        });

        test("should handle generic error", async () => {
            mockAxiosInstance.post.mockRejectedValue(new Error("Network timeout"));

            const result = await overseerr.createMovieRequest("550", "10", false);

            expect(result.success).toBe(false);
            expect(result.error).toBe("Failed to create request");
        });
    });

    describe("createTvRequest", () => {
        test("creates a tv request successfully", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 321,
                    mediaId: 1396,
                    is4k: false,
                },
            });

            const result = await overseerr.createTvRequest("1396", "10", false);

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "tv",
                mediaId: 1396,
                is4k: false,
                userId: 10,
                seasons: "all",
            });
            expect(result.success).toBe(true);
            expect(result.requestId).toBe(321);
        });

        test("creates a single-season tv request when seasons are provided", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 323,
                    mediaId: 1396,
                    is4k: false,
                },
            });

            const result = await overseerr.createTvRequest("1396", "10", false, null, [2]);

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "tv",
                mediaId: 1396,
                is4k: false,
                userId: 10,
                seasons: [2],
            });
            expect(result.success).toBe(true);
            expect(result.requestId).toBe(323);
        });

        test("handles HTTP 202 when all requested seasons are already requested", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                status: 202,
                data: {
                    message: "No seasons available to request",
                },
            });

            const result = await overseerr.createTvRequest("108978", "10", false, null, [4]);

            expect(result.success).toBe(false);
            expect(result.alreadyRequested).toBe(true);
            expect(result.error).toBe("No seasons available to request");
            expect(result.requestId).toBeUndefined();
        });

        test("uses selected profile override for tv when provided", async () => {
            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 322,
                    mediaId: 1396,
                    is4k: false,
                    profileId: 11,
                },
            });

            const result = await overseerr.createTvRequest("1396", "10", true, "11");

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "tv",
                mediaId: 1396,
                is4k: false,
                profileId: 11,
                userId: 10,
                seasons: "all",
            });
            expect(result.success).toBe(true);
        });
    });

    describe("quality profile mapping", () => {
        test("sends a profile ID only for 4K movies when enabled", async () => {
            jest.resetModules();

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "true";
            process.env.OVERSEERR_MOVIE_4K_PROFILE_ID = "7";
            process.env.OVERSEERR_TV_4K_PROFILE_ID = "15";

            const reloadedAxios = require("axios");
            reloadedAxios.create.mockReturnValue(mockAxiosInstance);
            const reloadedOverseerr = require("../src/services/overseerr");

            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 500,
                    mediaId: 550,
                    is4k: false,
                },
            });

            await reloadedOverseerr.createMovieRequest("550", "10", false);
            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "movie",
                mediaId: 550,
                is4k: false,
                userId: 10,
            });

            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 501,
                    mediaId: 550,
                    is4k: false,
                    profileId: 7,
                },
            });

            await reloadedOverseerr.createMovieRequest("550", "10", true);
            expect(mockAxiosInstance.post).toHaveBeenLastCalledWith("/api/v1/request", {
                mediaType: "movie",
                mediaId: 550,
                is4k: false,
                profileId: 7,
                userId: 10,
            });

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "false";
            delete process.env.OVERSEERR_MOVIE_4K_PROFILE_ID;
            delete process.env.OVERSEERR_TV_4K_PROFILE_ID;
        });

        test("leaves the profile out for 1080p series, so Seerr can pick the anime profile", async () => {
            jest.resetModules();

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "true";
            process.env.OVERSEERR_TV_4K_PROFILE_ID = "15";

            const reloadedAxios = require("axios");
            reloadedAxios.create.mockReturnValue(mockAxiosInstance);
            const reloadedOverseerr = require("../src/services/overseerr");
            mockAxiosInstance.post.mockResolvedValue({data: {id: 602}});

            await reloadedOverseerr.createTvRequest("63926", "10", false);

            expect(mockAxiosInstance.post.mock.calls[0][1]).not.toHaveProperty("profileId");

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "false";
            delete process.env.OVERSEERR_TV_4K_PROFILE_ID;
        });

        test("uses tv-specific mapped profile IDs for series requests", async () => {
            jest.resetModules();

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "true";
            process.env.OVERSEERR_MOVIE_4K_PROFILE_ID = "7";
            process.env.OVERSEERR_TV_4K_PROFILE_ID = "15";

            const reloadedAxios = require("axios");
            reloadedAxios.create.mockReturnValue(mockAxiosInstance);
            const reloadedOverseerr = require("../src/services/overseerr");

            mockAxiosInstance.post.mockResolvedValue({
                data: {
                    id: 601,
                    mediaId: 1396,
                    is4k: false,
                    profileId: 15,
                },
            });

            await reloadedOverseerr.createTvRequest("1396", "10", true);

            expect(mockAxiosInstance.post).toHaveBeenCalledWith("/api/v1/request", {
                mediaType: "tv",
                mediaId: 1396,
                is4k: false,
                profileId: 15,
                userId: 10,
                seasons: "all",
            });

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "false";
            delete process.env.OVERSEERR_MOVIE_4K_PROFILE_ID;
            delete process.env.OVERSEERR_TV_4K_PROFILE_ID;
        });

        test("fails mapping when media-specific IDs are missing", async () => {
            jest.resetModules();

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "true";
            delete process.env.OVERSEERR_MOVIE_4K_PROFILE_ID;
            delete process.env.OVERSEERR_TV_4K_PROFILE_ID;

            const reloadedAxios = require("axios");
            reloadedAxios.create.mockReturnValue(mockAxiosInstance);
            const reloadedOverseerr = require("../src/services/overseerr");

            const result = await reloadedOverseerr.createMovieRequest("550", "10", true);

            expect(result.success).toBe(false);
            expect(result.error).toContain("OVERSEERR_MOVIE_4K_PROFILE_ID");

            process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING = "false";
        });
    });

    describe("getRequestProfiles", () => {
        test("returns deduplicated sorted movie profiles", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: [
                    {
                        profiles: [
                            {id: 7, name: "4K", is4k: true},
                            {id: 3, name: "HD", isDefault: true},
                        ],
                    },
                    {
                        profiles: [
                            {id: 7, name: "4K", is4k: true},
                        ],
                    },
                ],
            });

            const result = await overseerr.getRequestProfiles("movie");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/settings/radarr");
            expect(result).toEqual([
                {id: 3, name: "HD", isDefault: true, is4k: false},
                {id: 7, name: "4K", isDefault: false, is4k: true},
            ]);
        });

        test("returns tv profiles from sonarr endpoint", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: [
                    {
                        qualityProfiles: [
                            {profileId: 1, name: "TV Default", isDefault: true},
                        ],
                    },
                ],
            });

            const result = await overseerr.getRequestProfiles("tv");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/settings/sonarr");
            expect(result).toEqual([
                {id: 1, name: "TV Default", isDefault: true, is4k: false},
            ]);
        });
    });

    describe("getUserRequests", () => {
        test("should fetch user requests successfully", async () => {
            const mockRequests = [
                {id: 1, mediaId: 550, type: "movie"},
                {id: 2, mediaId: 680, type: "movie"},
            ];

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: mockRequests,
                },
            });

            const result = await overseerr.getUserRequests("10");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/request", {
                params: {
                    take: 50,
                    skip: 0,
                    filter: "all",
                    sort: "added",
                    requestedBy: 10,
                },
            });
            expect(result).toEqual(mockRequests);
        });

        test("should return empty array on error", async () => {
            mockAxiosInstance.get.mockRejectedValue(new Error("API error"));

            const result = await overseerr.getUserRequests("10");

            expect(result).toEqual([]);
        });

        test("should return empty array if results is undefined", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {},
            });

            const result = await overseerr.getUserRequests("10");

            expect(result).toEqual([]);
        });
    });

    describe("deleteRequest", () => {
        test("should delete a request successfully", async () => {
            mockAxiosInstance.delete.mockResolvedValue({});

            const result = await overseerr.deleteRequest("123");

            expect(mockAxiosInstance.delete).toHaveBeenCalledWith("/api/v1/request/123");
            expect(result.success).toBe(true);
        });

        test("should handle deletion error", async () => {
            mockAxiosInstance.delete.mockRejectedValue({
                response: {
                    data: {
                        message: "Request not found",
                    },
                },
            });

            const result = await overseerr.deleteRequest("999");

            expect(result.success).toBe(false);
            expect(result.error).toBe("Request not found");
        });

        test("should handle generic deletion error", async () => {
            mockAxiosInstance.delete.mockRejectedValue(new Error("Network error"));

            const result = await overseerr.deleteRequest("123");

            expect(result.success).toBe(false);
            expect(result.error).toBe("Failed to delete request");
        });
    });

    describe("getRequestById", () => {
        test("returns request object for valid id", async () => {
            const request = {id: 1001, status: 2, media: {status: 3}};
            mockAxiosInstance.get.mockResolvedValue({data: request});

            const result = await overseerr.getRequestById("1001");

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/request/1001");
            expect(result).toEqual(request);
        });

        test("returns null on 404", async () => {
            mockAxiosInstance.get.mockRejectedValue({response: {status: 404}});

            const result = await overseerr.getRequestById("9999");
            expect(result).toBeNull();
        });
    });

    describe("getRequestById errors", () => {
        test.each([[502], [500], [undefined]])("throws on status %s", async (status) => {
            const error = Object.assign(new Error("failed"), status && {response: {status}});
            mockAxiosInstance.get.mockRejectedValue(error);

            await expect(overseerr.getRequestById("270")).rejects.toThrow("failed");
        });
    });

    describe("getAllUsers", () => {
        test("should fetch all users successfully", async () => {
            const mockUsers = [
                {id: 1, displayName: "User 1", email: "user1@example.com"},
                {id: 2, displayName: "User 2", email: "user2@example.com"},
            ];

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: mockUsers,
                },
            });

            const result = await overseerr.getAllUsers();

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/user");
            expect(result).toEqual(mockUsers);
        });

        test("should return empty array on error", async () => {
            mockAxiosInstance.get.mockRejectedValue(new Error("API error"));

            const result = await overseerr.getAllUsers();

            expect(result).toEqual([]);
        });
    });

    describe("getUserByIdentifier", () => {
        test("should find user by display name (case-insensitive)", async () => {
            const mockUsers = [
                {id: 1, displayName: "JohnDoe", email: "john@example.com", plexUsername: "john_plex"},
                {id: 2, displayName: "JaneSmith", email: "jane@example.com", plexUsername: null},
            ];

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: mockUsers,
                },
            });

            const result = await overseerr.getUserByIdentifier("johndoe");

            expect(result).toEqual(mockUsers[0]);
        });

        test("should find user by email (case-insensitive)", async () => {
            const mockUsers = [
                {id: 1, displayName: "JohnDoe", email: "john@example.com", plexUsername: "john_plex"},
                {id: 2, displayName: "JaneSmith", email: "jane@example.com", plexUsername: null},
            ];

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: mockUsers,
                },
            });

            const result = await overseerr.getUserByIdentifier("JANE@EXAMPLE.COM");

            expect(result).toEqual(mockUsers[1]);
        });

        test("should find user by Plex username (case-insensitive)", async () => {
            const mockUsers = [
                {id: 1, displayName: "JohnDoe", email: "john@example.com", plexUsername: "john_plex"},
            ];

            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: mockUsers,
                },
            });

            const result = await overseerr.getUserByIdentifier("JOHN_PLEX");

            expect(result).toEqual(mockUsers[0]);
        });

        test("should return null if user not found", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    results: [],
                },
            });

            const result = await overseerr.getUserByIdentifier("nonexistent");

            expect(result).toBeNull();
        });

        test("should return null on error", async () => {
            mockAxiosInstance.get.mockRejectedValue(new Error("API error"));

            const result = await overseerr.getUserByIdentifier("test");

            expect(result).toBeNull();
        });
    });

    describe("testConnection", () => {
        test("should return success on successful connection", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: {
                    version: "1.33.2",
                },
            });

            const result = await overseerr.testConnection();

            expect(mockAxiosInstance.get).toHaveBeenCalledWith("/api/v1/status");
            expect(result.success).toBe(true);
            expect(result.version).toBe("1.33.2");
            expect(result.status).toBe("connected");
        });

        test("should return error on connection failure", async () => {
            mockAxiosInstance.get.mockRejectedValue(new Error("Connection refused"));

            const result = await overseerr.testConnection();

            expect(result.success).toBe(false);
            expect(result.error).toBe("Connection refused");
        });
    });

    describe("caching", () => {
        beforeEach(() => {
            overseerr.clearCache();
        });

        test("caches search results for identical queries", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: { results: [{ id: 1, title: "Test", mediaType: "movie" }] },
            });

            const res1 = await overseerr.search("test", "movie");
            const res2 = await overseerr.search("test", "movie");

            expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
            expect(res1).toEqual(res2);
        });

        test("invalidates TV details cache on successful request creation", async () => {
            mockAxiosInstance.get.mockResolvedValue({
                data: { id: 108978, name: "Reacher", seasons: [] },
            });
            mockAxiosInstance.post.mockResolvedValue({
                status: 201,
                data: { id: 999, mediaId: 108978 },
            });

            await overseerr.getTvDetails("108978");
            expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);

            await overseerr.createTvRequest("108978", "1", false);
            await overseerr.getTvDetails("108978");

            expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
        });
    });
});
