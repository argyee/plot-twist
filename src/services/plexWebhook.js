const http = require("http");
const {URL} = require("url");
const logger = require("../utils/logger");

const PLEX_WEBHOOK_ENABLED = process.env.PLEX_WEBHOOK_ENABLED === "true";
const PLEX_WEBHOOK_HOST = process.env.PLEX_WEBHOOK_HOST || "0.0.0.0";
const PLEX_WEBHOOK_PORT = Number.parseInt(process.env.PLEX_WEBHOOK_PORT || "8787", 10);
const PLEX_WEBHOOK_PATH = process.env.PLEX_WEBHOOK_PATH || "/webhooks/plex";
const PLEX_WEBHOOK_TOKEN = process.env.PLEX_WEBHOOK_TOKEN || "";

function logPlexWebhookConfig() {
    logger.info("Plex webhook configuration", {
        enabled: PLEX_WEBHOOK_ENABLED,
        host: PLEX_WEBHOOK_HOST,
        port: PLEX_WEBHOOK_PORT,
        path: PLEX_WEBHOOK_PATH,
        tokenConfigured: !!PLEX_WEBHOOK_TOKEN,
    });
}

function normalizeTitle(value) {
    return (value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function extractBoundary(contentType = "") {
    const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    return match?.[1] || match?.[2] || null;
}

function extractMultipartPayload(rawBody, contentType) {
    const boundary = extractBoundary(contentType);
    if (!boundary) {
        return null;
    }

    const text = rawBody.toString("utf8");
    const parts = text.split(`--${boundary}`);

    for (const part of parts) {
        if (!part.includes("name=\"payload\"")) {
            continue;
        }

        const bodyStart = part.indexOf("\r\n\r\n");
        if (bodyStart === -1) {
            continue;
        }

        return part.slice(bodyStart + 4).replace(/\r\n$/, "").trim();
    }

    return null;
}

function parseWebhookPayload(rawBody, contentType = "") {
    if (contentType.includes("application/json")) {
        return JSON.parse(rawBody.toString("utf8"));
    }

    if (contentType.includes("multipart/form-data")) {
        const payloadText = extractMultipartPayload(rawBody, contentType);
        if (!payloadText) {
            throw new Error("Missing Plex payload field");
        }

        return JSON.parse(payloadText);
    }

    throw new Error(`Unsupported content type: ${contentType || "unknown"}`);
}

function extractGuidValues(metadata = {}) {
    const values = [metadata.guid, metadata.parentGuid, metadata.grandparentGuid];

    const guidCollections = [metadata.Guid, metadata.Guids, metadata.guids]
        .filter(Array.isArray);

    for (const collection of guidCollections) {
        for (const item of collection) {
            if (typeof item === "string") {
                values.push(item);
            } else if (item && typeof item === "object") {
                values.push(item.id, item.guid, item.value);
            }
        }
    }

    return values.filter(Boolean);
}

function extractTmdbId(metadata = {}) {
    const guidValues = extractGuidValues(metadata);

    for (const guid of guidValues) {
        const match = String(guid).match(/(?:tmdb|themoviedb):\/\/(\d+)/i);
        if (match) {
            return match[1];
        }
    }

    return null;
}

function extractLibraryEventData(payload = {}) {
    if (payload.event !== "library.new" || !payload.Metadata) {
        return null;
    }

    const metadata = payload.Metadata;
    const metadataType = metadata.type;
    const isMovie = metadataType === "movie";
    const isTv = ["show", "season", "episode"].includes(metadataType);

    if (!isMovie && !isTv) {
        return null;
    }

    return {
        mediaType: isMovie ? "movie" : "tv",
        metadataType,
        tmdbId: extractTmdbId(metadata),
        title: isMovie
            ? metadata.title
            : metadata.grandparentTitle || metadata.parentTitle || metadata.title,
        year: metadata.year || metadata.parentYear || metadata.grandparentYear || null,
        ratingKey: metadata.ratingKey || null,
    };
}

function findMatchingPendingNotifications(pendingNotifications, eventData) {
    const pending = pendingNotifications || [];
    if (!eventData) {
        return [];
    }

    const sameType = pending.filter((item) => item.media_type === eventData.mediaType);

    if (eventData.tmdbId) {
        const tmdbMatches = sameType.filter((item) => item.tmdb_id === String(eventData.tmdbId));
        if (tmdbMatches.length > 0) {
            return tmdbMatches;
        }
    }

    const normalizedIncomingTitle = normalizeTitle(eventData.title);
    if (!normalizedIncomingTitle) {
        return [];
    }

    return sameType.filter((item) => normalizeTitle(item.title) === normalizedIncomingTitle);
}

function isAuthorized(requestUrl, headers = {}) {
    if (!PLEX_WEBHOOK_TOKEN) {
        return true;
    }

    const urlToken = requestUrl.searchParams.get("token");
    const authHeader = headers.authorization || "";
    const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    return urlToken === PLEX_WEBHOOK_TOKEN || bearerToken === PLEX_WEBHOOK_TOKEN;
}

function startPlexWebhookServer(onLibraryNew) {
    if (!PLEX_WEBHOOK_ENABLED) {
        return null;
    }

    const server = http.createServer(async (req, res) => {
        let requestUrl;
        try {
            requestUrl = new URL(req.url, "http://localhost");
        } catch (_) {
            res.statusCode = 400;
            res.end("Bad Request");
            return;
        }

        if (req.method !== "POST" || requestUrl.pathname !== PLEX_WEBHOOK_PATH) {
            res.statusCode = 404;
            res.end("Not found");
            return;
        }

        if (!isAuthorized(requestUrl, req.headers)) {
            logger.warn("Rejected unauthorized Plex webhook request", {
                path: requestUrl.pathname,
            });
            res.statusCode = 401;
            res.end("Unauthorized");
            return;
        }

        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
            let eventData = null;

            try {
                const rawBody = Buffer.concat(chunks);
                const payload = parseWebhookPayload(rawBody, req.headers["content-type"] || "");
                eventData = extractLibraryEventData(payload);
            } catch (error) {
                logger.error("Failed to parse Plex webhook payload", {
                    error: error.message,
                });
                res.statusCode = 400;
                res.end("Bad Request");
                return;
            }

            // Respond immediately — Plex has a short timeout window.
            // Notification processing happens asynchronously after the response.
            res.statusCode = 200;
            res.end("OK");

            if (!eventData) {
                return;
            }

            onLibraryNew(eventData)
                .then((matchedCount) => {
                    logger.info("Processed Plex library webhook", {
                        mediaType: eventData.mediaType,
                        metadataType: eventData.metadataType,
                        tmdbId: eventData.tmdbId,
                        title: eventData.title,
                        matchedCount,
                    });
                })
                .catch((error) => {
                    logger.error("Failed to process Plex webhook notifications", {
                        error: error.message,
                        tmdbId: eventData.tmdbId,
                        title: eventData.title,
                    });
                });
        });
    });

    server.listen(PLEX_WEBHOOK_PORT, PLEX_WEBHOOK_HOST, () => {
        logger.info("Plex webhook server listening", {
            host: PLEX_WEBHOOK_HOST,
            port: PLEX_WEBHOOK_PORT,
            path: PLEX_WEBHOOK_PATH,
        });
    });

    server.on("error", (error) => {
        logger.error("Plex webhook server failed", {
            error: error.message,
        });
    });

    return server;
}

module.exports = {
    logPlexWebhookConfig,
    parseWebhookPayload,
    extractLibraryEventData,
    findMatchingPendingNotifications,
    startPlexWebhookServer,
    normalizeTitle,
};
