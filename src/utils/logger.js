/**
 * Winston Logger Utility
 * Provides structured logging with multiple transports and formats
 *
 * Log Levels:
 * - error: Critical errors that need immediate attention
 * - warn: Warning messages for potential issues
 * - info: General informational messages
 * - debug: Detailed debugging information (only in development)
 *
 * Transports:
 * - Console: Always on in development, off in production
 * - File: Production only — error.log + combined.log with 10MB rotation
 * - Loki: Optional — ships structured logs to Grafana Loki (set LOKI_URL)
 * - Discord: Optional — sends error/warn alerts to a Discord channel (set DISCORD_LOG_WEBHOOK_URL)
 *
 * Usage:
 * const logger = require('./utils/logger');
 * logger.info('Bot started', { username: 'BotName' });
 * logger.error('Connection failed', { error: err.message });
 * logger.success('Command registered', { name: 'movie' });
 */

const winston = require("winston");
const path = require("path");
const os = require("os");

const LOKI_URL = process.env.LOKI_URL || "";
const DISCORD_LOG_WEBHOOK_URL = process.env.DISCORD_LOG_WEBHOOK_URL || "";
const NODE_ENV = process.env.NODE_ENV || "development";

// Define log format for development (colorful, human-readable)
const devFormat = winston.format.combine(
    winston.format.colorize(),
    winston.format.timestamp({format: "HH:mm:ss"}),
    winston.format.printf(({timestamp, level, message, ...meta}) => {
        let msg = `${timestamp} [${level}]: ${message}`;
        // Add metadata if present
        if (Object.keys(meta).length > 0) {
            msg += ` ${JSON.stringify(meta)}`;
        }
        return msg;
    })
);

// Define log format for production (JSON for parsing/aggregation)
const prodFormat = winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({stack: true}), // Include stack traces
    winston.format.json()
);

// Create the logger instance
const logger = winston.createLogger({
    level:
        process.env.LOG_LEVEL ||
        (NODE_ENV === "production" ? "info" : "debug"),
    format: NODE_ENV === "production" ? prodFormat : devFormat,
    defaultMeta: {service: "discord-moviebot"},
    transports: [],
});

// Add console transport for development
if (NODE_ENV !== "production") {
    logger.add(new winston.transports.Console());
} else {
    // In production: log to files with size limits
    // Files will be capped at 10MB to prevent unbounded growth
    logger.add(
        new winston.transports.File({
            filename: path.join("logs", "error.log"),
            level: "error",
            maxsize: 10485760, // 10MB
            maxFiles: 3, // Keep 3 files: error.log, error.log.1, error.log.2
        })
    );
    logger.add(
        new winston.transports.File({
            filename: path.join("logs", "combined.log"),
            maxsize: 10485760, // 10MB
            maxFiles: 3, // Keep 3 files: combined.log, combined.log.1, combined.log.2
        })
    );
}

// ─── Optional: Grafana Loki Transport ─────────────────────────────────────────
// Ships structured JSON logs to Loki for querying in Grafana.
// Activate by setting LOKI_URL (e.g. http://192.168.1.100:3100)
// Filter in Grafana with: {app="plot-twist", environment="development|production"}
if (LOKI_URL) {
    try {
        const LokiTransport = require("winston-loki");
        logger.add(
            new LokiTransport({
                host: LOKI_URL,
                labels: {
                    app: "plot-twist",
                    environment: NODE_ENV,
                    host: os.hostname(),
                },
                json: true,
                format: winston.format.json(),
                replaceTimestamp: true,
                onConnectionError: (err) => {
                    // Log to console/file only — avoid infinite loop
                    console.error("Loki transport connection error:", err.message);
                },
            })
        );
    } catch (err) {
        console.error("Failed to initialise Loki transport:", err.message);
    }
}

// ─── Optional: Discord Webhook Transport (errors & warnings only) ─────────────
// Posts error/warn log entries to a Discord channel for instant visibility.
// Activate by setting DISCORD_LOG_WEBHOOK_URL to a Discord webhook URL.
// Rate-limited internally to avoid hitting Discord's 30 msgs/min limit.
if (DISCORD_LOG_WEBHOOK_URL) {
    const Transport = require("winston-transport");
    const axios = require("axios");

    const LEVEL_COLORS = {error: 0xff0000, warn: 0xffaa00};
    const LEVEL_TITLES = {error: "🔴 ERROR", warn: "🟡 WARNING"};
    const MIN_INTERVAL_MS = 2000; // 2 seconds between messages

    class DiscordWebhookTransport extends Transport {
        constructor(opts) {
            super(opts);
            this.webhookUrl = opts.webhookUrl;
            this.lastSentAt = 0;
            this.queue = [];
            this.sending = false;
        }

        log(info, callback) {
            setImmediate(() => this.emit("logged", info));

            // Only forward error and warn levels
            if (info.level !== "error" && info.level !== "warn") {
                callback();
                return;
            }

            this.queue.push(info);
            this._processQueue();
            callback();
        }

        async _processQueue() {
            if (this.sending || this.queue.length === 0) {
                return;
            }

            const now = Date.now();
            const waitMs = Math.max(0, MIN_INTERVAL_MS - (now - this.lastSentAt));

            if (waitMs > 0) {
                setTimeout(() => this._processQueue(), waitMs);
                return;
            }

            this.sending = true;
            const info = this.queue.shift();

            try {
                const metaFields = Object.entries(info)
                    .filter(([k]) => !["level", "message", "timestamp", "service", "splat"].includes(k))
                    .slice(0, 10)
                    .map(([k, v]) => ({name: k, value: String(v).slice(0, 200), inline: true}));

                await axios.post(this.webhookUrl, {
                    embeds: [{
                        title: LEVEL_TITLES[info.level] || info.level.toUpperCase(),
                        description: `\`\`\`${String(info.message).slice(0, 2000)}\`\`\``,
                        color: LEVEL_COLORS[info.level] || 0x808080,
                        fields: metaFields.length > 0 ? metaFields : undefined,
                        footer: {text: `${NODE_ENV} · ${os.hostname()}`},
                        timestamp: new Date().toISOString(),
                    }],
                    username: "Plot Twist Logs",
                }, {timeout: 5000});

                this.lastSentAt = Date.now();
            } catch (_) {
                // Silently drop — avoid recursive logging
            }

            this.sending = false;
            if (this.queue.length > 0) {
                setTimeout(() => this._processQueue(), MIN_INTERVAL_MS);
            }
        }
    }

    logger.add(new DiscordWebhookTransport({
        webhookUrl: DISCORD_LOG_WEBHOOK_URL,
        level: "warn", // Captures both 'warn' and 'error'
    }));
}

// Add convenience method for success messages (with emoji for consistency)
logger.success = (message, meta = {}) => {
    logger.info(`✅ ${message}`, meta);
};

module.exports = logger;
