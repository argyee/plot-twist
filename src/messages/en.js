/**
 * English Messages
 * All user-facing text in English
 */

module.exports = {
    commandRequestDescription: "Request a movie or series on Plex",
    commandRequestOptionTitle: "Movie or series title to request",

    overseerr: {
        notLinked:
            "❌ You haven't linked your Plex account yet! Ask an admin to link your account using `/overseerr link`.",
        notLinkedUser: (username) =>
            `❌ ${username} is not linked to an Overseerr account.`,
        alreadyLinked: (username, overseerrUsername) =>
            `❌ ${username} is already linked to Overseerr account: **${overseerrUsername}**`,
        linkSuccess: (username, overseerrUsername) =>
            `✅ Successfully linked ${username} to Overseerr account: **${overseerrUsername}**`,
        linkFailed: "❌ Failed to create link. Please try again.",
        unlinkSuccess: (username) =>
            `✅ Successfully unlinked ${username} from Overseerr.`,
        unlinkFailed: "❌ Failed to remove link. Please try again.",
        userNotFound: (identifier) =>
            `❌ No Overseerr user found with identifier: **${identifier}**\n\nMake sure the user has logged into Overseerr at least once.`,

        requestSuccess: (title, is4k) =>
            `✅ **${title}** has been requested${is4k ? " in 4K" : ""}! You'll be notified when it's available.`,
        requestSuccessSeason: (title, seasonNumber, is4k) =>
            `✅ **Season ${seasonNumber}** of **${title}** has been requested${is4k ? " in 4K" : ""}! You'll be notified when it's available.`,
        requestSuccessSeasons: (title, seasonNumbers, is4k) =>
            `✅ **Seasons ${seasonNumbers}** of **${title}** have been requested${is4k ? " in 4K" : ""}! You'll be notified when they're available.`,
        requestFailed: (error) => `❌ Failed to submit request: ${error}`,
        alreadyAvailable: "🟢 This title is already available on Plex!",
        alreadyAvailableNo4kUpgrade:
            "🟢 This is already available on Plex. I can't request a 4K upgrade for something that's already there, so ask an admin if you need it in 4K.",
        alreadyRequested:
            "🟡 This title has already been requested. It will be added soon!",
        titleNotSelected:
            "❌ Pick a title from the list that appears while you type. Typed text on its own doesn't work.",
        seasonRequired: "❌ Please select a season (or All Seasons) for series requests.",
        seasonSelectTitleFirst: "❌ Select a series title first, then pick a season.",
        seasonInvalid: "❌ Invalid season value. Use `all` or comma-separated seasons like `1,5,6`.",
        seasonNotFound: (seasonLabel) =>
            `❌ ${seasonLabel} not found for this series.`,
        seasonAlreadyAvailable: (seasonLabel) =>
            `🟢 ${seasonLabel} already available on Plex!`,
        seasonAlreadyRequested: (seasonLabel) =>
            `🟡 ${seasonLabel} already requested. They will be added soon!`,
        cancelSuccess: "✅ Request cancelled successfully.",
        cancelSuccessApproved:
            "✅ Request cancelled, and you won't get a message about it. It was already approved, so it may still be downloaded.",
        cancelNotPossible: "❌ This request can't be cancelled any more.",
        cancelFailed: (error) => `❌ Failed to cancel request: ${error}`,
        dmNotification: (title, type, is4k) =>
            `🎉 Your requested ${type === "tv" ? "series" : "movie"} **${title}**${is4k ? " (4K)" : ""} is now available on Plex!`,

        noRequests:
            "You haven't requested anything yet. Use `/request` to submit your first movie or series request!",

        notConfigured:
            "❌ Overseerr is not configured. Please set OVERSEERR_URL and OVERSEERR_API_KEY in your .env file.",
        connectionSuccess: (version) =>
            `✅ Connected to Overseerr successfully!\n\n**Version:** ${version}`,
        connectionFailed: (error) =>
            `❌ Failed to connect to Overseerr:\n${error}`,
        noLinks: "No users are currently linked to Overseerr accounts.",
        linkedAccountsList: (count) => `**Linked Overseerr Accounts (${count}):**`,
    },

    request: {
        typeLabel: "Media type",
        typeMovie: "Movie",
        typeSeries: "Series",
        modalTitle: "Request on Plex",
        modalTitleWith: (title) => `Request: ${title}`,
        qualityLabel: "Quality (type '4k' for 4K, or leave empty)",
        qualityPlaceholder: "Leave empty for 1080p, type '4k' for 4K",
        seasonLabel: "Season to request (series only)",
    },

    myRequests: {
        commandDescription: "View your Overseerr requests",
        title: "📥 Your Requests",
        linkedAs: (username) => `Linked as ${username}`,
        pendingStatus: (count) => `🟡 Pending (${count})`,
        approvedStatus: (count) => `🔵 Approved/Processing (${count})`,
        availableStatus: (count) => `🟢 Available (${count})`,
        declinedStatus: (count) => `🔴 Declined (${count})`,
        failedStatus: (count) => `⚠️ Failed (${count})`,
        showingCount: (shown, total) => `Showing ${shown} of ${total} requests`,
        showingRange: (start, end, total) =>
            `Showing ${start}-${end} of ${total} requests`,
        pageIndicator: (current, total) => `Page ${current}/${total}`,
        requestIdHint: "Numbers shown before each title are Overseerr request IDs.",
        cancelButton: "Cancel",
        cancelButtonFor: (requestId) => `Cancel #${requestId}`,
        previousPage: "Previous",
        nextPage: "Next",
    },

    overseerrCommand: {
        description: "Manage Overseerr integration",
        linkDescription: "Link a Discord user to their Overseerr account",
        linkUserOption: "Discord user to link",
        linkIdentifierOption: "Overseerr username or Plex email",
        unlinkDescription: "Unlink a Discord user from Overseerr",
        unlinkUserOption: "Discord user to unlink",
        statusDescription: "Check Overseerr connection status",
        listDescription: "List all linked accounts",
    },

    errors: {
        genericError: "❌ An error occurred processing your request.",
    },
};
