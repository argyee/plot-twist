/**
 * Request and media status helpers
 *
 * Seerr uses two different status enums. They share numbers but not meanings,
 * so a request status must never be read as a media status.
 */

const REQUEST_STATUS = {
    PENDING: 1,
    APPROVED: 2,
    DECLINED: 3,
    FAILED: 4,
    COMPLETED: 5,
};

const MEDIA_STATUS = {
    UNKNOWN: 1,
    PENDING: 2,
    PROCESSING: 3,
    PARTIALLY_AVAILABLE: 4,
    AVAILABLE: 5,
    BLOCKLISTED: 6,
    DELETED: 7,
};

/**
 * Whether everything in a request is available.
 * For series, only the requested seasons count, not the rest of the show.
 * @param {Object|null} request - Seerr request object
 * @returns {boolean}
 */
function isRequestAvailable(request) {
    if (!request) return false;
    if (request.status === REQUEST_STATUS.COMPLETED) return true;

    const media = request.media || {};
    const statusKey = request.is4k ? "status4k" : "status";
    const mediaAvailable = media[statusKey] === MEDIA_STATUS.AVAILABLE;
    const requestedSeasons = Array.isArray(request.seasons) ? request.seasons : [];

    if (requestedSeasons.length === 0) {
        return mediaAvailable;
    }

    // Seerr's request list leaves out media.seasons, so only the show status is known there
    if (!Array.isArray(media.seasons)) {
        return (
            mediaAvailable ||
            requestedSeasons.every((s) => s.status === REQUEST_STATUS.COMPLETED)
        );
    }

    const mediaSeasonByNumber = new Map(media.seasons.map((s) => [s.seasonNumber, s]));
    return requestedSeasons.every(
        (s) =>
            s.status === REQUEST_STATUS.COMPLETED ||
            mediaSeasonByNumber.get(s.seasonNumber)?.[statusKey] === MEDIA_STATUS.AVAILABLE
    );
}

/**
 * State of a request as shown to the user
 * @param {Object} request - Seerr request object
 * @returns {'pending'|'approved'|'available'|'declined'|'failed'}
 */
function getRequestState(request) {
    if (request.status === REQUEST_STATUS.DECLINED) return "declined";
    if (isRequestAvailable(request)) return "available";
    if (request.status === REQUEST_STATUS.FAILED) return "failed";
    if (request.status === REQUEST_STATUS.PENDING) return "pending";
    return "approved";
}

/**
 * Whether a request can still be cancelled
 * @param {Object} request - Seerr request object
 * @returns {boolean}
 */
function isCancellable(request) {
    return ["pending", "approved"].includes(getRequestState(request));
}

module.exports = {
    REQUEST_STATUS,
    MEDIA_STATUS,
    isRequestAvailable,
    getRequestState,
    isCancellable,
};
