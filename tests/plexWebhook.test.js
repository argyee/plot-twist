const {
    extractLibraryEventData,
    findMatchingPendingNotifications,
    normalizeTitle,
    parseWebhookPayload,
} = require("../src/services/plexWebhook");

describe("Plex webhook service", () => {
    describe("parseWebhookPayload", () => {
        test("parses multipart payload field", () => {
            const json = JSON.stringify({event: "library.new", Metadata: {type: "movie", title: "Madagascar"}});
            const boundary = "----PlexBoundary";
            const body = Buffer.from(
                `--${boundary}\r\n` +
                `Content-Disposition: form-data; name="payload"\r\n\r\n` +
                `${json}\r\n` +
                `--${boundary}--\r\n`
            );

            const result = parseWebhookPayload(body, `multipart/form-data; boundary=${boundary}`);
            expect(result.event).toBe("library.new");
            expect(result.Metadata.title).toBe("Madagascar");
        });
    });

    describe("extractLibraryEventData", () => {
        test("extracts movie tmdb id from guid", () => {
            const result = extractLibraryEventData({
                event: "library.new",
                Metadata: {
                    type: "movie",
                    title: "Madagascar",
                    guid: "tmdb://953",
                    year: 2005,
                },
            });

            expect(result).toEqual({
                mediaType: "movie",
                metadataType: "movie",
                tmdbId: "953",
                title: "Madagascar",
                year: 2005,
                ratingKey: null,
            });
        });

        test("extracts tv title from episode payload", () => {
            const result = extractLibraryEventData({
                event: "library.new",
                Metadata: {
                    type: "episode",
                    title: "Pilot",
                    grandparentTitle: "Lost",
                    grandparentGuid: "tmdb://4607",
                },
            });

            expect(result.mediaType).toBe("tv");
            expect(result.tmdbId).toBe("4607");
            expect(result.title).toBe("Lost");
        });
    });

    describe("findMatchingPendingNotifications", () => {
        const pendingNotifications = [
            {
                request_id: "1",
                tmdb_id: "953",
                media_type: "movie",
                title: "Madagascar",
            },
            {
                request_id: "2",
                tmdb_id: "1399",
                media_type: "tv",
                title: "Game of Thrones",
            },
        ];

        test("matches by tmdb id first", () => {
            const matches = findMatchingPendingNotifications(pendingNotifications, {
                mediaType: "movie",
                tmdbId: "953",
                title: "Different Title",
            });

            expect(matches).toHaveLength(1);
            expect(matches[0].request_id).toBe("1");
        });

        test("falls back to normalized title", () => {
            const matches = findMatchingPendingNotifications(pendingNotifications, {
                mediaType: "tv",
                tmdbId: null,
                title: "game of thrones",
            });

            expect(matches).toHaveLength(1);
            expect(matches[0].request_id).toBe("2");
        });

        test("normalizes accents and punctuation", () => {
            expect(normalizeTitle("Pokémon: The First Movie!")).toBe("pokemon the first movie");
        });
    });
});
