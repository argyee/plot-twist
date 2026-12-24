// Database setup and queries using better-sqlite3
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");
const logger = require("../utils/logger");

// Determine database path based on NODE_ENV
let dbPath;
if (process.env.NODE_ENV === "production") {
    dbPath = path.join(__dirname, "..", "..", "data", "movies.db");
} else if (process.env.NODE_ENV === "test") {
    dbPath = ":memory:";
} else {
    dbPath = path.join(__dirname, "..", "..", "data", "movies_dev.db");
}

logger.info("Database path determined", {dbPath, nodeEnv: process.env.NODE_ENV});

// Ensure data directory exists (not needed for :memory:)
if (dbPath !== ":memory:") {
    const dataDir = path.dirname(dbPath);
    if (!fs.existsSync(dataDir)) {
        logger.info("Creating data directory", {dataDir});
        fs.mkdirSync(dataDir, {recursive: true});
    }
}

// Initialize database
const db = new Database(dbPath);

// Enable WAL mode for better concurrency
db.pragma("journal_mode = WAL");

// Create tables
function initDatabase() {
    // Overseerr account linking table
    db.exec(`
        CREATE TABLE IF NOT EXISTS overseerr_links
        (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            discord_user_id TEXT UNIQUE NOT NULL,
            overseerr_user_id TEXT NOT NULL,
            overseerr_username TEXT,
            plex_username TEXT,
            linked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            linked_by TEXT
        )
    `);

    // Pending notifications table — tracks requests awaiting DM on availability
    db.exec(`
        CREATE TABLE IF NOT EXISTS pending_notifications
        (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            discord_user_id TEXT NOT NULL,
            request_id TEXT NOT NULL UNIQUE,
            tmdb_id TEXT NOT NULL,
            media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
            title TEXT NOT NULL,
            is4k INTEGER DEFAULT 0,
            added_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    logger.success("Database tables initialized");
}

// ─── Overseerr Links ─────────────────────────────────────────────────────────

function linkOverseerAccount(discordUserId, overseerrUserId, overseerrUsername, plexUsername, linkedBy) {
    const stmt = db.prepare(`
        INSERT OR REPLACE INTO overseerr_links
            (discord_user_id, overseerr_user_id, overseerr_username, plex_username, linked_by)
        VALUES (?, ?, ?, ?, ?)
    `);

    const result = stmt.run(discordUserId, overseerrUserId, overseerrUsername, plexUsername, linkedBy);
    const wasLinked = result.changes > 0;

    logger.debug("Link Overseerr account", {
        discordUserId,
        overseerrUserId,
        overseerrUsername,
        wasLinked,
    });

    return wasLinked;
}

function getOverseerLink(discordUserId) {
    const stmt = db.prepare(`SELECT * FROM overseerr_links WHERE discord_user_id = ?`);
    return stmt.get(discordUserId) || null;
}

function unlinkOverseerAccount(discordUserId) {
    try {
        const stmt = db.prepare(`DELETE FROM overseerr_links WHERE discord_user_id = ?`);
        stmt.run(discordUserId);
        logger.debug("Unlink Overseerr account", {discordUserId});
        return true;
    } catch (error) {
        logger.error("Error unlinking Overseerr account", {
            error: error.message,
            discordUserId,
        });
        return false;
    }
}

function getAllOverseerLinks() {
    const stmt = db.prepare(`SELECT * FROM overseerr_links ORDER BY linked_at DESC`);
    return stmt.all();
}

// ─── Pending Notifications ────────────────────────────────────────────────────

/**
 * Track a new request for DM notification when it becomes available
 */
function addPendingNotification(discordUserId, requestId, tmdbId, mediaType, title, is4k) {
    if (!discordUserId || requestId === undefined || requestId === null || tmdbId === undefined || tmdbId === null) {
        logger.warn("Skipping pending notification - missing required ID fields", {
            discordUserId,
            requestId,
            tmdbId,
            title,
        });
        return false;
    }

    const stmt = db.prepare(`
        INSERT OR IGNORE INTO pending_notifications
            (discord_user_id, request_id, tmdb_id, media_type, title, is4k)
        VALUES (?, ?, ?, ?, ?, ?)
    `);
    const result = stmt.run(discordUserId, requestId.toString(), tmdbId.toString(), mediaType, title, is4k ? 1 : 0);

    logger.debug("Added pending notification", {discordUserId, requestId, title, mediaType});
    return result.changes > 0;
}

/**
 * Get all pending notifications (for polling loop)
 */
function getAllPendingNotifications() {
    const stmt = db.prepare(`SELECT * FROM pending_notifications ORDER BY added_at ASC`);
    return stmt.all();
}

/**
 * Check whether a request still has a pending notification
 */
function isNotificationPending(requestId) {
    const stmt = db.prepare(`SELECT 1 FROM pending_notifications WHERE request_id = ?`);
    return stmt.get(requestId.toString()) !== undefined;
}

/**
 * Remove a pending notification after DM is sent
 */
function removePendingNotification(requestId) {
    if (requestId === undefined || requestId === null) {
        return false;
    }
    const stmt = db.prepare(`DELETE FROM pending_notifications WHERE request_id = ?`);
    const result = stmt.run(requestId.toString());
    return result.changes > 0;
}

// Initialize database on load
initDatabase();

module.exports = {
    db,
    linkOverseerAccount,
    getOverseerLink,
    unlinkOverseerAccount,
    getAllOverseerLinks,
    addPendingNotification,
    getAllPendingNotifications,
    isNotificationPending,
    removePendingNotification,
};

