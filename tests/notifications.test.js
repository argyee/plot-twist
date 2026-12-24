/**
 * Tests for availability notifications
 */

process.env.NODE_ENV = "test";

jest.mock("../src/services/overseerr", () => ({getRequestById: jest.fn()}));

const {getRequestById} = require("../src/services/overseerr");
const db = require("../src/services/database");
const {createNotificationService} = require("../src/services/notifications");

const send = jest.fn();
const client = {users: {fetch: jest.fn(async () => ({send}))}};
const available = {status: 5, type: "movie"};

describe("Availability notifications", () => {
    let service;

    beforeEach(() => {
        jest.resetAllMocks();
        client.users.fetch.mockImplementation(async () => ({send}));
        db.db.exec("DELETE FROM pending_notifications");
        service = createNotificationService(client);
    });

    const addMovie = () => db.addPendingNotification("user-1", 1, 42, "movie", "Movie", false);
    const addSeason3 = () =>
        db.addPendingNotification("user-1", 2, 99, "tv", "Show - Season 3", false);
    const pendingCount = () => db.getAllPendingNotifications().length;

    describe("polling", () => {
        test("sends a DM once when the request is available", async () => {
            addMovie();
            getRequestById.mockResolvedValue(available);

            await service.processPendingNotifications();
            await service.processPendingNotifications();

            expect(send).toHaveBeenCalledTimes(1);
            expect(pendingCount()).toBe(0);
        });

        test("keeps the notification when Seerr can't be reached", async () => {
            addMovie();
            getRequestById.mockRejectedValueOnce(new Error("Request failed with status code 502"));

            await service.processPendingNotifications();
            expect(pendingCount()).toBe(1);

            getRequestById.mockResolvedValue(available);
            await service.processPendingNotifications();
            expect(send).toHaveBeenCalledTimes(1);
        });

        test("drops the notification when the request no longer exists", async () => {
            addMovie();
            getRequestById.mockResolvedValue(null);

            await service.processPendingNotifications();

            expect(send).not.toHaveBeenCalled();
            expect(pendingCount()).toBe(0);
        });

        test.each([[50007], [50278], [10013]])(
            "gives up when the user can't receive DMs (code %i)",
            async (code) => {
                addMovie();
                getRequestById.mockResolvedValue(available);
                send.mockRejectedValue(Object.assign(new Error("Cannot send messages"), {code}));

                await service.processPendingNotifications();

                expect(pendingCount()).toBe(0);
            }
        );

        test("retries after other Discord errors", async () => {
            addMovie();
            getRequestById.mockResolvedValue(available);
            send.mockRejectedValueOnce(Object.assign(new Error("Server error"), {status: 500}));

            await service.processPendingNotifications();
            expect(pendingCount()).toBe(1);

            await service.processPendingNotifications();
            expect(send).toHaveBeenCalledTimes(2);
            expect(pendingCount()).toBe(0);
        });
    });

    describe("Plex webhook", () => {
        const showEvent = {mediaType: "tv", metadataType: "show", tmdbId: "99", title: "Show"};
        const seasonRequest = (season3Status) => ({
            status: 2,
            type: "tv",
            seasons: [{seasonNumber: 3, status: 2}],
            media: {
                status: 4,
                seasons: [
                    {seasonNumber: 1, status: 5},
                    {seasonNumber: 3, status: season3Status},
                ],
            },
        });

        test("doesn't announce a season when only another season is there", async () => {
            addSeason3();
            getRequestById.mockResolvedValue(seasonRequest(3));

            await service.processPlexWebhookAvailability(showEvent);

            expect(send).not.toHaveBeenCalled();
            expect(pendingCount()).toBe(1);
        });

        test("announces a season when Seerr says that it's complete", async () => {
            addSeason3();
            getRequestById.mockResolvedValue(seasonRequest(5));

            await service.processPlexWebhookAvailability(showEvent);

            expect(send).toHaveBeenCalledTimes(1);
            expect(pendingCount()).toBe(0);
        });

        test("announces a movie right away, without asking Seerr", async () => {
            addMovie();

            await service.processPlexWebhookAvailability({
                mediaType: "movie",
                metadataType: "movie",
                tmdbId: "42",
                title: "Movie",
            });

            expect(send).toHaveBeenCalledTimes(1);
            expect(getRequestById).not.toHaveBeenCalled();
        });

        test("sends one DM when several events and a poll arrive together", async () => {
            addSeason3();
            getRequestById.mockResolvedValue(seasonRequest(5));

            await Promise.all([
                service.processPlexWebhookAvailability(showEvent),
                service.processPlexWebhookAvailability(showEvent),
                service.processPendingNotifications(),
            ]);

            expect(send).toHaveBeenCalledTimes(1);
        });
    });
});
