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
 *   6 = BLOCKLISTED
 *   7 = DELETED
 *
 * Request status codes are a separate enum, see utils/requestStatus.js.
 */

const axios = require("axios");
const logger = require("../utils/logger");
const {MEDIA_STATUS, REQUEST_STATUS} = require("../utils/requestStatus");

const OVERSEERR_URL = process.env.OVERSEERR_URL;
const OVERSEERR_API_KEY = process.env.OVERSEERR_API_KEY;
const OVERSEERR_USE_QUALITY_PROFILE_MAPPING =
    process.env.OVERSEERR_USE_QUALITY_PROFILE_MAPPING === "true";
const OVERSEERR_MOVIE_4K_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_MOVIE_4K_PROFILE_ID);
const OVERSEERR_TV_4K_PROFILE_ID =
    parseOptionalInt(process.env.OVERSEERR_TV_4K_PROFILE_ID);

function get4kProfileId(mediaType) {
    return mediaType === "tv" ? OVERSEERR_TV_4K_PROFILE_ID : OVERSEERR_MOVIE_4K_PROFILE_ID;
}

function getMissingProfileError(mediaType) {
    const name = mediaType === "tv" ? "OVERSEERR_TV_4K_PROFILE_ID" : "OVERSEERR_MOVIE_4K_PROFILE_ID";
    return `${name} is required when OVERSEERR_USE_QUALITY_PROFILE_MAPPING=true`;
}

function logQualityProfileMappingConfig() {
    const mappingEnabled = OVERSEERR_USE_QUALITY_PROFILE_MAPPING;

    logger.info("Quality profile mapping configuration", {
        mappingEnabled,
        movieProfile4kId: OVERSEERR_MOVIE_4K_PROFILE_ID,
        tvProfile4kId: OVERSEERR_TV_4K_PROFILE_ID,
    });

    if (
        mappingEnabled &&
        (OVERSEERR_MOVIE_4K_PROFILE_ID === null || OVERSEERR_TV_4K_PROFILE_ID === null)
    ) {
        logger.warn("Quality profile mapping is enabled but 4K profile IDs are incomplete", {
            hasMovie4kProfile: OVERSEERR_MOVIE_4K_PROFILE_ID !== null,
            hasTv4kProfile: OVERSEERR_TV_4K_PROFILE_ID !== null,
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
        payload.is4k = false;

        // Leave the profile out for 1080p. Seerr then uses its default profile, or the anime
        // profile for anime series. A profile sent from here would override the anime one.
        if (!is4k) {
            return payload;
        }

        const profileId = get4kProfileId(mediaType);
        if (profileId === null) {
            return {
                success: false,
                error: getMissingProfileError(mediaType),
            };
        }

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

/**
 * Whether 4K requests go to the normal Radarr/Sonarr with a 4K profile, instead of to a
 * separate 4K server. Seerr then tracks a single status for both qualities.
 */
function usesQualityProfileMapping() {
    return OVERSEERR_USE_QUALITY_PROFILE_MAPPING;
}

/**
 * Encode a search query. Seerr also rejects the reserved characters that
 * encodeURIComponent leaves as they are, such as the "!" in "Mamma Mia!".
 */
function encodeSearchQuery(query) {
    return encodeURIComponent(query).replace(
        /[!'()*]/g,
        (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    );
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
            alreadyRequested: error.response?.status === 409,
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

        const encodedQuery = encodeSearchQuery(normalizedQuery);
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
 * @param {{is4k?: boolean}} options - is4k reads the status on a separate 4K server
 * @returns {Promise<Array<{seasonNumber:number,status:number,available:boolean,requested:boolean,processing:boolean,partiallyAvailable:boolean}>>}
 */
async function getTvSeasons(tmdbId, {is4k = false} = {}) {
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

    // Seasons that Seerr won't accept again because a request for them is still open. Completed
    // requests don't count: their seasons may have been deleted since, and mediaInfo knows that.
    const isActive = (status) =>
        status !== REQUEST_STATUS.DECLINED && status !== REQUEST_STATUS.COMPLETED;
    const requests = Array.isArray(details?.mediaInfo?.requests) ? details.mediaInfo.requests : [];
    const activelyRequestedSeasons = new Set(
        requests
            .filter((r) => !!r.is4k === is4k && isActive(r.status))
            .flatMap((r) => (Array.isArray(r.seasons) ? r.seasons : []))
            .filter((s) => isActive(s?.status))
            .map((s) => parseOptionalInt(s?.seasonNumber))
    );

    const seasons = rawSeasons
        .map((season) => {
            const seasonNumber = parseOptionalInt(season?.seasonNumber);
            const seasonMediaInfo = seasonNumber !== null
                ? mediaInfoSeasonsByNumber.get(seasonNumber)
                : null;
            const hasActiveRequest = activelyRequestedSeasons.has(seasonNumber);

            const explicitStatus = is4k
                ? normalizeOverseerrStatus(seasonMediaInfo?.status4k)
                : normalizeOverseerrStatus(
                    season?.status ?? season?.mediaInfo?.status ?? seasonMediaInfo?.status
                );

            const availableFlag = season?.available === true || season?.mediaInfo?.available === true;
            const partiallyAvailableFlag =
                season?.partiallyAvailable === true ||
                season?.mediaInfo?.partiallyAvailable === true;
            const requestedFlag = season?.requested === true || season?.mediaInfo?.requested === true || hasActiveRequest;
            const processingFlag = season?.processing === true || season?.mediaInfo?.processing === true;

            let status = explicitStatus;
            if (!status || status === MEDIA_STATUS.UNKNOWN || (status === MEDIA_STATUS.DELETED && hasActiveRequest)) {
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
            const requested = (status >= 2 && status < 4) || (requestedFlag && !available);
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

        return {
            success: false,
            alreadyRequested: error.response?.status === 409,
            error: errorMessage,
        };
    }
}

/**
 * Get a single request by ID
 * @param {string|number} requestId - Overseerr request ID
 * @returns {Promise<Object|null>} Request object, or null if the request doesn't exist
 * @throws When Overseerr can't be reached or returns another error. Callers delete data
 *   when a request is gone, so an outage must not look like a missing request.
 */
async function getRequestById(requestId) {
    if (!api) throw new Error("Overseerr is not configured");

    try {
        const response = await api.get(`/api/v1/request/${requestId}`);
        return response.data;
    } catch (error) {
        if (error.response?.status === 404) return null;
        throw error;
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
    usesQualityProfileMapping,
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
