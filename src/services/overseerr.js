/**
 * Overseerr Service
 * Handles communication with Overseerr API for media requests and availability.
 *
 * Overseerr media status codes:
 *   1 = UNKNOWN
 *   2 = PENDING
 *   3 = PROCESSING
 *   4 = PARTIALLY_AVAILABLE
 *   5 = AVAILABLE
 *
 * Overseerr request status codes:
 *   1 = PENDING_APPROVAL
 *   2 = APPROVED
 *   3 = DECLINED
 *   4 = AVAILABLE (Overseerr marks request as available once media is ready)
 */

const axios = require("axios");
const logger = require("../utils/logger");

const OVERSEERR_URL = process.env.OVERSEERR_URL;
const OVERSEERR_API_KEY = process.env.OVERSEERR_API_KEY;
const OVERSEERR_USE_QUALITY_PROFILE_MAPPING =
    process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING === "true";
const OVERSEERR_MOVIE_1080P_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_MOVIE_1080P_PROFILE_ID);
const OVERSEERR_MOVIE_4K_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_MOVIE_4K_PROFILE_ID);
const OVERSEERR_TV_1080P_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_TV_1080P_PROFILE_ID);
const OVERSEERR_TV_4K_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_TV_4K_PROFILE_ID);

function getMappedProfileId(mediaType, is4k) {
    if (mediaType === "tv") {
        return is4k ? OVERSEERR_TV_4K_PROFILE_ID : OVERSEERR_TV_1080P_PROFILE_ID;
    }
    return is4k ? OVERSEERR_MOVIE_4K_PROFILE_ID : OVERSEERR_MOVIE_1080P_PROFILE_ID;
}

function getMissingProfileError(mediaType, is4k) {
    if (mediaType === "tv") {
        return is4k
            ? "OVERSEERR_TV_4K_PROFILE_ID is required when OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true"
            : "OVERSEERR_TV_1080P_PROFILE_ID is required when OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true";
    }

    return is4k
        ? "OVERSEERR_MOVIE_4K_PROFILE_ID is required when OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true"
        : "OVERSEERR_MOVIE_1080P_PROFILE_ID is required when OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true";
}

function logQualityProfileMappingConfig() {
    const mappingEnabled = OVERSEERR_USE_QUALITY_PROFILE_MAPPING;
    const hasMovie1080pProfile = OVERSEERR_MOVIE_1080P_PROFILE_ID !== null;
    const hasMovie4kProfile = OVERSEERR_MOVIE_4K_PROFILE_ID !== null;
    const hasTv1080pProfile = OVERSEERR_TV_1080P_PROFILE_ID !== null;
    const hasTv4kProfile = OVERSEERR_TV_4K_PROFILE_ID !== null;

    logger.info("Quality profile mapping configuration", {
        mappingEnabled,
        movieProfile1080pId: OVERSEERR_MOVIE_1080P_PROFILE_ID,
        movieProfile4kId: OVERSEERR_MOVIE_4K_PROFILE_ID,
        tvProfile1080pId: OVERSEERR_TV_1080P_PROFILE_ID,
        tvProfile4kId: OVERSEERR_TV_4K_PROFILE_ID,
    });

    if (
        mappingEnabled &&
        (!hasMovie1080pProfile || !hasMovie4kProfile || !hasTv1080pProfile || !hasTv4kProfile)
    ) {
        logger.warn("Quality profile mapping is enabled but profile IDs are incomplete", {
            hasMovie1080pProfile,
            hasMovie4kProfile,
            hasTv1080pProfile,
            hasTv4kProfile,
        });
    }
}

function parseOptionalInt(value) {
    if (value === undefined || value === null || value === "") {
        return null;
    }

    const parsed = Number.parseInt(value, 10);
    return Number.isNaN(parsed) ? null : parsed;
}

function normalizeOverseerrStatus(value) {
    const numeric = parseOptionalInt(value);
    if (numeric !== null) {
        return numeric;
    }

    const normalized = (value || "").toString().trim().toUpperCase();
    switch (normalized) {
    case "UNKNOWN":
        return 1;
    case "PENDING":
        return 2;
    case "PROCESSING":
        return 3;
    case "PARTIALLY_AVAILABLE":
        return 4;
    case "AVAILABLE":
        return 5;
    default:
        return 0;
    }
}

function buildRequestPayload(
    mediaType,
    tmdbId,
    overseerrUserId,
    is4k,
    selectedProfileId = null,
    requestedSeasons = "all"
) {
    const payload = {
        mediaType,
        mediaId: parseInt(tmdbId),
        userId: parseInt(overseerrUserId),
    };

    if (mediaType === "tv") {
        payload.seasons = requestedSeasons;
    }

    if (selectedProfileId !== null && selectedProfileId !== undefined && selectedProfileId !== "") {
        payload.is4k = false;
        payload.profileId = parseInt(selectedProfileId);
        return payload;
    }

    if (OVERSEERR_USE_QUALITY_PROFILE_MAPPING) {
        const profileId = getMappedProfileId(mediaType, is4k);

        if (profileId === null) {
            return {
                success: false,
                error: getMissingProfileError(mediaType, is4k),
            };
        }

        payload.is4k = false;
        payload.profileId = profileId;
        return payload;
    }

    if (!is4k) {
        payload.is4k = false;
        return payload;
    }
    payload.is4k = true;
    return payload;
}

// Check if Overseerr is configured
const isConfigured = () => {
    return !!(OVERSEERR_URL && OVERSEERR_API_KEY);
};

// Create axios instance with Overseerr configuration
const api = isConfigured()
    ? axios.create({
        baseURL: OVERSEERR_URL,
        headers: {
            "X-Api-Key": OVERSEERR_API_KEY,
            "Content-Type": "application/json",
        },
        timeout: 10000,
    })
    : null;

// In-memory TTL caches for search and TV details
const searchCache = new Map();
const tvDetailsCache = new Map();
const SEARCH_CACHE_TTL_MS = 60 * 1000;
const TV_DETAILS_CACHE_TTL_MS = 60 * 1000;

function getFromCache(cache, key, ttlMs) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > ttlMs) {
        cache.delete(key);
        return null;
    }
    return entry.data;
}

function setInCache(cache, key, data) {
    if (cache.size > 200) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
    }
    cache.set(key, { data, timestamp: Date.now() });
}

function invalidateMediaCache(tmdbId) {
    if (tmdbId !== undefined && tmdbId !== null) {
        tvDetailsCache.delete(tmdbId.toString());
        tvDetailsCache.delete(Number(tmdbId));
    }
}

function clearCache() {
    searchCache.clear();
    tvDetailsCache.clear();
}

/**
 * Get movie status from Overseerr
 * @param {string} tmdbId - TMDB movie ID
 * @returns {Promise<Object>} Movie status information
 */
async function getMovieStatus(tmdbId) {
    if (!api) {
        return {available: false, requested: false, processing: false};
    }

    try {
        logger.debug("Checking movie status in Overseerr", {tmdbId});
        const response = await api.get(`/api/v1/movie/${tmdbId}`);
        const mediaInfo = response.data.mediaInfo;

        logger.debug("Received Overseerr response", {
            tmdbId,
            status: mediaInfo?.status,
            status4k: mediaInfo?.status4k,
        });

        const parsed = parseMediaInfo(mediaInfo);

        logger.debug("Processed movie status", {
            tmdbId,
            available: parsed.available,
            requested: parsed.requested,
        });

        return parsed;
    } catch (error) {
        if (error.response?.status === 404) {
            // Movie not in Overseerr system yet
            logger.debug("Movie not found in Overseerr", {tmdbId});
            return {available: false, requested: false, processing: false};
        }
        logger.error("Error getting movie status from Overseerr", {
            tmdbId,
            error: error.message,
        });
        return {available: false, requested: false, processing: false};
    }
}

/**
 * Create a movie request in Overseerr
 * @param {string} tmdbId - TMDB movie ID
 * @param {string} overseerrUserId - Overseerr user ID
 * @param {boolean} is4k - Whether to request 4K quality
 * @param {number|string|null} selectedProfileId - Optional profile ID override
 * @returns {Promise<Object>} Request result
 */
async function createMovieRequest(tmdbId, overseerrUserId, is4k = false, selectedProfileId = null) {
    if (!api) {
        return {
            success: false,
            error: "Overseerr is not configured",
        };
    }

    let payload = null;

    try {
        payload = buildRequestPayload(
            "movie",
            tmdbId,
            overseerrUserId,
            is4k,
            selectedProfileId
        );

        if (payload.error) {
            return {
                success: false,
                error: payload.error,
            };
        }

        const requestedQuality = is4k ? "4k" : "1080p";
        const mappingEnabled = OVERSEERR_USE_QUALITY_PROFILE_MAPPING;
        const appliedProfileId = payload.profileId ?? null;

        const response = await api.post("/api/v1/request", payload);

        if (response.status === 202 || !response.data?.id) {
            logger.warn("Movie request accepted but no new request created in Overseerr", {
                tmdbId,
                overseerrUserId,
                status: response.status,
                responseData: response.data,
            });
            return {
                success: false,
                alreadyRequested: true,
                error: response.data?.message || "This movie has already been requested or is available",
            };
        }

        invalidateMediaCache(tmdbId);

        logger.info("Movie request created in Overseerr", {
            tmdbId,
            overseerrUserId,
            is4k,
            requestedQuality,
            mappingEnabled,
            appliedProfileId,
            requestId: response.data.id,
        });

        return {
            success: true,
            request: response.data,
            requestId: response.data.id,
        };
    } catch (error) {
        logger.error("Error creating movie request in Overseerr", {
            tmdbId,
            overseerrUserId,
            is4k,
            requestedQuality: is4k ? "4k" : "1080p",
            mappingEnabled: OVERSEERR_USE_QUALITY_PROFILE_MAPPING,
            appliedProfileId: payload?.profileId ?? null,
            error: error.message,
            status: error.response?.status,
        });

        let errorMessage = "Failed to create request";

        if (error.response?.data?.message) {
            errorMessage = error.response.data.message;
        } else if (error.response?.status === 409) {
            errorMessage = "This movie has already been requested";
        } else if (error.response?.status === 403) {
            errorMessage = "You don't have permission to request movies";
        } else if (error.response?.status === 429) {
            errorMessage = "You've reached your request quota";
        }

        return {
            success: false,
            error: errorMessage,
        };
    }
}

/**
 * Get all requests for a specific user
 * @param {string} overseerrUserId - Overseerr user ID
 * @returns {Promise<Array>} List of user's requests
 */
async function getUserRequests(overseerrUserId) {
    if (!api) {
        return [];
    }

    try {
        const response = await api.get("/api/v1/request", {
            params: {
                take: 50,
                skip: 0,
                filter: "all",
                sort: "added",
                requestedBy: parseInt(overseerrUserId),
            },
        });

        return response.data.results || [];
    } catch (error) {
        logger.error("Error getting user requests from Overseerr", {
            overseerrUserId,
            error: error.message,
        });
        return [];
    }
}

/**
 * Delete a request
 * @param {string} requestId - Request ID to delete
 * @returns {Promise<Object>} Deletion result
 */
async function deleteRequest(requestId) {
    if (!api) {
        return {success: false, error: "Overseerr is not configured"};
    }

    try {
        await api.delete(`/api/v1/request/${requestId}`);
        logger.info("Request deleted from Overseerr", {requestId});
        return {success: true};
    } catch (error) {
        logger.error("Error deleting request from Overseerr", {
            requestId,
            error: error.message,
        });
        return {
            success: false,
            error: error.response?.data?.message || "Failed to delete request",
        };
    }
}

/**
 * Get all Overseerr users
 * @returns {Promise<Array>} List of Overseerr users
 */
async function getAllUsers() {
    if (!api) {
        return [];
    }

    try {
        const response = await api.get("/api/v1/user");
        return response.data.results || [];
    } catch (error) {
        logger.error("Error getting users from Overseerr", {
            error: error.message,
        });
        return [];
    }
}

/**
 * Get Overseerr user by username or email
 * @param {string} identifier - Username or email
 * @returns {Promise<Object|null>} User object or null
 */
async function getUserByIdentifier(identifier) {
    if (!api) {
        return null;
    }

    try {
        const users = await getAllUsers();
        const lowerIdentifier = identifier.toLowerCase();

        return (
            users.find(
                (user) =>
                    user.displayName?.toLowerCase() === lowerIdentifier ||
                    user.email?.toLowerCase() === lowerIdentifier ||
                    user.plexUsername?.toLowerCase() === lowerIdentifier
            ) || null
        );
    } catch (error) {
        logger.error("Error finding user in Overseerr", {
            identifier,
            error: error.message,
        });
        return null;
    }
}

/**
 * Test Overseerr connection
 * @returns {Promise<Object>} Connection test result
 */
async function testConnection() {
    if (!api) {
        return {success: false, error: "Overseerr is not configured"};
    }

    try {
        const response = await api.get("/api/v1/status");
        logger.info("Overseerr connection test successful", {
            version: response.data.version,
        });
        return {
            success: true,
            version: response.data.version,
            status: "connected",
        };
    } catch (error) {
        logger.error("Overseerr connection test failed", {
            error: error.message,
        });
        return {
            success: false,
            error: error.message,
        };
    }
}

/**
 * Search for movies and/or TV shows via Overseerr (includes live availability)
 * @param {string} query - Search query
 * @param {'movie'|'tv'|'all'} type - Filter results by media type
 * @returns {Promise<Array>} Array of results with availability inline
 */
async function search(query, type = "all") {
    if (!api) {
        return [];
    }

    try {
        const normalizedQuery = (query || "").trim();
        if (!normalizedQuery) {
            return [];
        }

        const cacheKey = `${type}:${normalizedQuery.toLowerCase()}`;
        const cachedResults = getFromCache(searchCache, cacheKey, SEARCH_CACHE_TTL_MS);
        if (cachedResults) {
            logger.debug("Returning cached Overseerr search results", {
                query: normalizedQuery,
                type,
                resultsCount: cachedResults.length,
            });
            return cachedResults;
        }

        logger.debug("Searching via Overseerr", {query: normalizedQuery, type});

        const encodedQuery = encodeURIComponent(normalizedQuery);
        const response = await api.get(`/api/v1/search?query=${encodedQuery}`);

        let results = response.data.results || [];

        // Filter by type if requested
        if (type !== "all") {
            results = results.filter((r) => r.mediaType === type);
        }

        // Exclude person results
        results = results.filter((r) => r.mediaType !== "person");

        logger.debug("Overseerr search completed", {
            query: normalizedQuery,
            type,
            resultsCount: results.length,
        });

        setInCache(searchCache, cacheKey, results);

        return results;
    } catch (error) {
        logger.error("Error searching via Overseerr", {
            error: error.message,
            status: error.response?.status,
            responseData: error.response?.data,
            query,
            type,
        });
        return [];
    }
}

/**
 * Derive availability flags from an Overseerr mediaInfo object
 * @param {Object|null} mediaInfo
 * @returns {{available: boolean, available4k: boolean, requested: boolean, requested4k: boolean, processing: boolean}}
 */
function parseMediaInfo(mediaInfo) {
    const status = normalizeOverseerrStatus(mediaInfo?.status);
    const status4k = normalizeOverseerrStatus(mediaInfo?.status4k);

    return {
        available: status === 4 || status === 5,
        partiallyAvailable: status === 4,
        available4k: status4k === 4 || status4k === 5,
        partiallyAvailable4k: status4k === 4,
        requested: status >= 2 && status < 4,
        requested4k: status4k >= 2 && status4k < 4,
        processing: status === 3,
        processing4k: status4k === 3,
        mediaInfo,
    };
}

/**
 * Get TV show status from Overseerr
 * @param {string|number} tmdbId - TMDB TV show ID
 * @returns {Promise<Object>} TV show status information
 */
async function getTvStatus(tmdbId) {
    if (!api) {
        return {available: false, requested: false, processing: false};
    }

    try {
        logger.debug("Checking TV show status in Overseerr", {tmdbId});
        const response = await api.get(`/api/v1/tv/${tmdbId}`);
        const mediaInfo = response.data.mediaInfo;

        const parsed = parseMediaInfo(mediaInfo);

        logger.debug("Processed TV status", {
            tmdbId,
            available: parsed.available,
            requested: parsed.requested,
        });

        return parsed;
    } catch (error) {
        if (error.response?.status === 404) {
            logger.debug("TV show not found in Overseerr", {tmdbId});
            return {available: false, requested: false, processing: false};
        }
        logger.error("Error getting TV status from Overseerr", {
            tmdbId,
            error: error.message,
        });
        return {available: false, requested: false, processing: false};
    }
}

/**
 * Get TV show details from Overseerr by TMDB ID
 * @param {string|number} tmdbId - TMDB TV show ID
 * @returns {Promise<Object|null>} TV details payload or null
 */
async function getTvDetails(tmdbId) {
    if (!api || !tmdbId) {
        return null;
    }

    const cacheKey = tmdbId.toString();
    const cached = getFromCache(tvDetailsCache, cacheKey, TV_DETAILS_CACHE_TTL_MS);
    if (cached) {
        return cached;
    }

    try {
        const response = await api.get(`/api/v1/tv/${tmdbId}`);
        const data = response.data || null;
        if (data) {
            setInCache(tvDetailsCache, cacheKey, data);
        }
        return data;
    } catch (error) {
        if (error.response?.status !== 404) {
            logger.warn("Failed to fetch TV details from Overseerr", {
                tmdbId,
                error: error.message,
                status: error.response?.status,
            });
        }
        return null;
    }
}

/**
 * Get normalized season status list for a TV show
 * @param {string|number} tmdbId - TMDB TV show ID
 * @returns {Promise<Array<{seasonNumber:number,status:number,available:boolean,requested:boolean,processing:boolean,partiallyAvailable:boolean}>>}
 */
async function getTvSeasons(tmdbId) {
    const details = await getTvDetails(tmdbId);
    const rawSeasons = Array.isArray(details?.seasons) ? details.seasons : [];
    const mediaInfoSeasons = Array.isArray(details?.mediaInfo?.seasons)
        ? details.mediaInfo.seasons
        : [];
    const mediaInfoSeasonsByNumber = new Map(
        mediaInfoSeasons
            .map((season) => ({
                seasonNumber: parseOptionalInt(season?.seasonNumber),
                season,
            }))
            .filter((entry) => entry.seasonNumber !== null)
            .map((entry) => [entry.seasonNumber, entry.season])
    );

    // Extract season requests from active media requests (exclude declined: status 3)
    const activeRequests = Array.isArray(details?.mediaInfo?.requests)
        ? details.mediaInfo.requests.filter((r) => r.status !== 3)
        : [];

    const requestedSeasonsFromRequests = new Map();
    for (const req of activeRequests) {
        if (Array.isArray(req.seasons)) {
            for (const s of req.seasons) {
                const sNum = parseOptionalInt(s?.seasonNumber);
                if (sNum !== null) {
                    const sStatus = normalizeOverseerrStatus(s?.status ?? req.status);
                    const isAvailable = sStatus === 5 || s?.status === 5;
                    const isRequested = sStatus >= 1 && sStatus < 4;
                    const isProcessing = sStatus === 3 || sStatus === 4;

                    const existing = requestedSeasonsFromRequests.get(sNum) || {
                        available: false,
                        requested: false,
                        processing: false,
                        status: 0,
                    };

                    requestedSeasonsFromRequests.set(sNum, {
                        available: existing.available || isAvailable,
                        requested: existing.requested || isRequested,
                        processing: existing.processing || isProcessing,
                        status: Math.max(existing.status, sStatus),
                    });
                }
            }
        }
    }

    const seasons = rawSeasons
        .map((season) => {
            const seasonNumber = parseOptionalInt(season?.seasonNumber);
            const seasonMediaInfo = seasonNumber !== null
                ? mediaInfoSeasonsByNumber.get(seasonNumber)
                : null;
            const fromRequests = seasonNumber !== null
                ? requestedSeasonsFromRequests.get(seasonNumber)
                : null;

            const fromMediaOrSeason = normalizeOverseerrStatus(
                season?.status ?? season?.mediaInfo?.status ?? seasonMediaInfo?.status
            );
            const fromReqStatus = fromRequests?.status || 0;
            const explicitStatus = (fromMediaOrSeason >= 2)
                ? fromMediaOrSeason
                : (fromReqStatus >= 2 ? fromReqStatus : fromMediaOrSeason);

            const availableFlag = season?.available === true || season?.mediaInfo?.available === true || fromRequests?.available === true;
            const partiallyAvailableFlag =
                season?.partiallyAvailable === true ||
                season?.mediaInfo?.partiallyAvailable === true;
            const requestedFlag = season?.requested === true || season?.mediaInfo?.requested === true || fromRequests?.requested === true;
            const processingFlag = season?.processing === true || season?.mediaInfo?.processing === true || fromRequests?.processing === true;

            let status = explicitStatus;
            if (!status || status === 1) {
                if (partiallyAvailableFlag) {
                    status = 4;
                } else if (availableFlag) {
                    status = 5;
                } else if (processingFlag) {
                    status = 3;
                } else if (requestedFlag) {
                    status = 2;
                } else {
                    status = status || 0;
                }
            }

            const available = status === 4 || status === 5 || availableFlag || partiallyAvailableFlag;
            const partiallyAvailable = status === 4 || partiallyAvailableFlag;
            const requested = (status >= 2 && status < 4) || requestedFlag;
            const processing = status === 3 || processingFlag;

            return {
                seasonNumber,
                status,
                available,
                partiallyAvailable,
                requested,
                processing,
            };
        })
        .filter((season) => season.seasonNumber !== null && season.seasonNumber > 0)
        .sort((a, b) => a.seasonNumber - b.seasonNumber);

    return seasons;
}

/**
 * Get media title from Overseerr by TMDB ID
 * @param {'movie'|'tv'} mediaType - Media type
 * @param {string|number} tmdbId - TMDB media ID
 * @returns {Promise<string|null>} Media title or null
 */
async function getMediaTitle(mediaType, tmdbId) {
    if (!api || !tmdbId) {
        return null;
    }

    const normalizedType = mediaType === "tv" ? "tv" : "movie";
    const endpoint = `/api/v1/${normalizedType}/${tmdbId}`;

    try {
        const response = await api.get(endpoint);
        return response.data?.title || response.data?.name || null;
    } catch (error) {
        if (error.response?.status !== 404) {
            logger.warn("Failed to resolve media title from Overseerr", {
                mediaType: normalizedType,
                tmdbId,
                error: error.message,
            });
        }
        return null;
    }
}

/**
 * Create a TV show request in Overseerr
 * @param {string|number} tmdbId - TMDB TV show ID
 * @param {string|number} overseerrUserId - Overseerr user ID
 * @param {boolean} is4k - Whether to request 4K quality
 * @param {number|string|null} selectedProfileId - Optional profile ID override
 * @param {"all"|number[]} requestedSeasons - Requested seasons payload
 * @returns {Promise<Object>} Request result
 */
async function createTvRequest(
    tmdbId,
    overseerrUserId,
    is4k = false,
    selectedProfileId = null,
    requestedSeasons = "all"
) {
    if (!api) {
        return {success: false, error: "Overseerr is not configured"};
    }

    let payload = null;

    try {
        payload = buildRequestPayload(
            "tv",
            tmdbId,
            overseerrUserId,
            is4k,
            selectedProfileId,
            requestedSeasons
        );

        if (payload.error) {
            return {
                success: false,
                error: payload.error,
            };
        }

        const requestedQuality = is4k ? "4k" : "1080p";
        const mappingEnabled = OVERSEERR_USE_QUALITY_PROFILE_MAPPING;
        const appliedProfileId = payload.profileId ?? null;

        const response = await api.post("/api/v1/request", payload);

        if (response.status === 202 || !response.data?.id) {
            logger.warn("TV request accepted but no new request created in Overseerr", {
                tmdbId,
                overseerrUserId,
                status: response.status,
                responseData: response.data,
            });
            return {
                success: false,
                alreadyRequested: true,
                error: response.data?.message || "No new seasons available to request (already requested or available)",
            };
        }

        invalidateMediaCache(tmdbId);

        logger.info("TV request created in Overseerr", {
            tmdbId,
            overseerrUserId,
            is4k,
            requestedSeasons,
            requestedQuality,
            mappingEnabled,
            appliedProfileId,
            requestId: response.data.id,
        });

        return {
            success: true,
            request: response.data,
            requestId: response.data.id,
        };
    } catch (error) {
        logger.error("Error creating TV request in Overseerr", {
            tmdbId,
            overseerrUserId,
            is4k,
            requestedSeasons,
            requestedQuality: is4k ? "4k" : "1080p",
            mappingEnabled: OVERSEERR_USE_QUALITY_PROFILE_MAPPING,
            appliedProfileId: payload?.profileId ?? null,
            error: error.message,
            status: error.response?.status,
        });

        let errorMessage = "Failed to create request";
        if (error.response?.data?.message) {
            errorMessage = error.response.data.message;
        } else if (error.response?.status === 409) {
            errorMessage = "This series has already been requested";
        } else if (error.response?.status === 403) {
            errorMessage = "You don't have permission to request series";
        } else if (error.response?.status === 429) {
            errorMessage = "You've reached your request quota";
        }

        return {success: false, error: errorMessage};
    }
}

/**
 * Get a single request by ID (used for notification polling)
 * @param {string|number} requestId - Overseerr request ID
 * @returns {Promise<Object|null>} Request object or null
 */
async function getRequestById(requestId) {
    if (!api) return null;

    try {
        const response = await api.get(`/api/v1/request/${requestId}`);
        return response.data;
    } catch (error) {
        if (error.response?.status === 404) return null;
        logger.error("Error fetching request by ID", {
            requestId,
            error: error.message,
        });
        return null;
    }
}

/**
 * Get request profiles from Overseerr service settings
 * @param {'movie'|'tv'} mediaType - Media type
 * @returns {Promise<Array<{id:number,name:string,isDefault:boolean,is4k:boolean}>>}
 */
async function getRequestProfiles(mediaType) {
    if (!api) {
        return [];
    }

    const endpoint = mediaType === "tv" ? "/api/v1/settings/sonarr" : "/api/v1/settings/radarr";

    try {
        const response = await api.get(endpoint);
        const services = Array.isArray(response.data) ? response.data : [];

        const profileMap = new Map();

        for (const service of services) {
            const profiles = Array.isArray(service.profiles)
                ? service.profiles
                : Array.isArray(service.qualityProfiles)
                    ? service.qualityProfiles
                    : [];

            for (const profile of profiles) {
                const profileId = parseOptionalInt(profile.id ?? profile.profileId);
                if (profileId === null) {
                    continue;
                }

                if (!profileMap.has(profileId)) {
                    profileMap.set(profileId, {
                        id: profileId,
                        name: profile.name || `Profile ${profileId}`,
                        isDefault: !!profile.isDefault,
                        is4k: !!profile.is4k,
                    });
                }
            }
        }

        return Array.from(profileMap.values()).sort((a, b) => {
            if (a.isDefault !== b.isDefault) {
                return a.isDefault ? -1 : 1;
            }
            return a.name.localeCompare(b.name);
        });
    } catch (error) {
        logger.warn("Failed to fetch Overseerr request profiles", {
            mediaType,
            endpoint,
            error: error.message,
            status: error.response?.status,
        });
        return [];
    }
}

module.exports = {
    isConfigured,
    search,
    parseMediaInfo,
    getMediaTitle,
    getMovieStatus,
    getTvStatus,
    getTvDetails,
    getTvSeasons,
    createMovieRequest,
    createTvRequest,
    getRequestProfiles,
    getUserRequests,
    deleteRequest,
    getRequestById,
    getAllUsers,
    getUserByIdentifier,
    testConnection,
    logQualityProfileMappingConfig,
    invalidateMediaCache,
    clearCache,
};
