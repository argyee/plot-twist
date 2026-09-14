/**
 * Tests for database.js
 */

process.env.NODE_ENV = "test";

const database = require("../src/services/database");

describe("Database Service", () => {
    beforeEach(() => {
        database.db.exec("DELETE FROM overseerr_links");
        database.db.exec("DELETE FROM pending_notifications");
    });

    afterAll(() => {
        database.db.close();
    });

    describe("overseerr_links", () => {
        test("links and fetches a user", () => {
            const linked = database.linkOverseerAccount(
                "discord-1",
                "42",
                "plexUser",
                "plexUser",
                "admin-1"
            );

            expect(linked).toBe(true);

            const link = database.getOverseerLink("discord-1");
            expect(link).toBeDefined();
            expect(link.overseerr_user_id).toBe("42");
            expect(link.overseerr_username).toBe("plexUser");
        });

        test("unlinks a user", () => {
            database.linkOverseerAccount("discord-1", "42", "plexUser", "plexUser", "admin-1");
            const removed = database.unlinkOverseerAccount("discord-1");

            expect(removed).toBe(true);
            expect(database.getOverseerLink("discord-1")).toBeNull();
        });
    });

    describe("pending_notifications", () => {
        test("adds and returns pending notifications", () => {
            const added = database.addPendingNotification(
                "discord-1",
                "1001",
                "550",
                "movie",
                "Fight Club",
                true
            );

            expect(added).toBe(true);

            const pending = database.getAllPendingNotifications();
            expect(pending).toHaveLength(1);
            expect(pending[0].request_id).toBe("1001");
            expect(pending[0].media_type).toBe("movie");
            expect(pending[0].is4k).toBe(1);
        });

        test("ignores duplicate request id", () => {
            database.addPendingNotification("discord-1", "1001", "550", "movie", "Fight Club", false);
            const addedDuplicate = database.addPendingNotification(
                "discord-1",
                "1001",
                "550",
                "movie",
                "Fight Club",
                false
            );

            expect(addedDuplicate).toBe(false);
            expect(database.getAllPendingNotifications()).toHaveLength(1);
        });

        test("removes pending notification by request id", () => {
            database.addPendingNotification("discord-1", "1001", "550", "movie", "Fight Club", false);
            const removed = database.removePendingNotification("1001");

            expect(removed).toBe(true);
            expect(database.getAllPendingNotifications()).toHaveLength(0);
        });

        test("safely handles null/undefined arguments without throwing", () => {
            expect(database.addPendingNotification(null, "1001", "550", "movie", "Title", false)).toBe(false);
            expect(database.addPendingNotification("discord-1", undefined, "550", "movie", "Title", false)).toBe(false);
            expect(database.addPendingNotification("discord-1", "1001", undefined, "movie", "Title", false)).toBe(false);
            expect(database.removePendingNotification(undefined)).toBe(false);
            expect(database.removePendingNotification(null)).toBe(false);
        });
    });
});
