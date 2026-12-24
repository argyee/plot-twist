/**
 * Greek Messages
 * All user-facing text in Greek
 */

module.exports = {
    commandRequestDescription: "Ζήτησε ταινία ή σειρά στο Plex",
    commandRequestOptionTitle: "Τίτλος ταινίας ή σειράς για αίτημα",

    overseerr: {
        notLinked:
            "❌ Δεν έχεις συνδέσει τον λογαριασμό σου στο Plex! Ζήτα από έναν admin να συνδέσει τον λογαριασμό σου με `/overseerr link`.",
        notLinkedUser: (username) =>
            `❌ Ο ${username} δεν είναι συνδεδεμένος με λογαριασμό Overseerr.`,
        alreadyLinked: (username, overseerrUsername) =>
            `❌ Ο ${username} είναι ήδη συνδεδεμένος με λογαριασμό Overseerr: **${overseerrUsername}**`,
        linkSuccess: (username, overseerrUsername) =>
            `✅ Επιτυχής σύνδεση του ${username} με λογαριασμό Overseerr: **${overseerrUsername}**`,
        linkFailed: "❌ Αποτυχία δημιουργίας σύνδεσης. Δοκίμασε ξανά.",
        unlinkSuccess: (username) =>
            `✅ Επιτυχής αποσύνδεση του ${username} από το Overseerr.`,
        unlinkFailed: "❌ Αποτυχία αφαίρεσης σύνδεσης. Δοκίμασε ξανά.",
        userNotFound: (identifier) =>
            `❌ Δεν βρέθηκε χρήστης Overseerr με αναγνωριστικό: **${identifier}**\n\nΣιγουρέψου ότι ο χρήστης έχει συνδεθεί στο Overseerr τουλάχιστον μία φορά.`,

        requestSuccess: (title, is4k) =>
            `✅ Το **${title}** ζητήθηκε${is4k ? " σε 4K" : ""}! Θα ειδοποιηθείς όταν γίνει διαθέσιμο.`,
        requestSuccessSeason: (title, seasonNumber, is4k) =>
            `✅ Η **Σεζόν ${seasonNumber}** του **${title}** ζητήθηκε${is4k ? " σε 4K" : ""}! Θα ειδοποιηθείς όταν γίνει διαθέσιμη.`,
        requestSuccessSeasons: (title, seasonNumbers, is4k) =>
            `✅ Οι **Σεζόν ${seasonNumbers}** του **${title}** ζητήθηκαν${is4k ? " σε 4K" : ""}! Θα ειδοποιηθείς όταν γίνουν διαθέσιμες.`,
        requestFailed: (error) => `❌ Αποτυχία υποβολής αιτήματος: ${error}`,
        alreadyAvailable: "🟢 Αυτός ο τίτλος είναι ήδη διαθέσιμος στο Plex!",
        alreadyAvailableNo4kUpgrade:
            "🟢 Είναι ήδη διαθέσιμο στο Plex. Δεν μπορώ να ζητήσω αναβάθμιση σε 4K για κάτι που υπάρχει ήδη, οπότε ρώτησε έναν admin αν το χρειάζεσαι σε 4K.",
        alreadyRequested:
            "🟡 Αυτός ο τίτλος έχει ήδη ζητηθεί. Θα προστεθεί σύντομα!",
        titleNotSelected:
            "❌ Επίλεξε τίτλο από τη λίστα που εμφανίζεται καθώς γράφεις. Δεν αρκεί να γράψεις μόνο το κείμενο.",
        seasonRequired: "❌ Επίλεξε σεζόν (ή Όλες οι Σεζόν) για αιτήματα σειρών.",
        seasonSelectTitleFirst: "❌ Επίλεξε πρώτα τίτλο σειράς και μετά σεζόν.",
        seasonInvalid: "❌ Μη έγκυρη τιμή σεζόν. Χρησιμοποίησε `all` ή λίστα όπως `1,5,6`.",
        seasonNotFound: (seasonLabel) =>
            `❌ ${seasonLabel} δεν βρέθηκε/βρέθηκαν για αυτή τη σειρά.`,
        seasonAlreadyAvailable: (seasonLabel) =>
            `🟢 ${seasonLabel} ήδη διαθέσιμη/διαθέσιμες στο Plex!`,
        seasonAlreadyRequested: (seasonLabel) =>
            `🟡 ${seasonLabel} έχει/έχουν ήδη ζητηθεί. Θα προστεθούν σύντομα!`,
        cancelSuccess: "✅ Το αίτημα ακυρώθηκε επιτυχώς.",
        cancelSuccessApproved:
            "✅ Το αίτημα ακυρώθηκε και δεν θα λάβεις μήνυμα γι' αυτό. Είχε ήδη εγκριθεί, οπότε μπορεί να κατέβει παρ' όλα αυτά.",
        cancelNotPossible: "❌ Αυτό το αίτημα δεν μπορεί πλέον να ακυρωθεί.",
        cancelFailed: (error) => `❌ Αποτυχία ακύρωσης αιτήματος: ${error}`,
        dmNotification: (title, type, is4k) =>
            `🎉 Η ${type === "tv" ? "σειρά" : "ταινία"} **${title}**${is4k ? " (4K)" : ""} που ζήτησες είναι πλέον διαθέσιμη στο Plex!`,

        noRequests:
            "Δεν έχεις κάνει αίτημα ακόμα. Χρησιμοποίησε το `/request` για το πρώτο σου αίτημα ταινίας ή σειράς!",

        notConfigured:
            "❌ Το Overseerr δεν είναι ρυθμισμένο. Όρισε τα OVERSEERR_URL και OVERSEERR_API_KEY στο .env αρχείο σου.",
        connectionSuccess: (version) =>
            `✅ Επιτυχής σύνδεση με το Overseerr!\n\n**Έκδοση:** ${version}`,
        connectionFailed: (error) =>
            `❌ Αποτυχία σύνδεσης με το Overseerr:\n${error}`,
        noLinks: "Κανένας χρήστης δεν είναι συνδεδεμένος με λογαριασμό Overseerr.",
        linkedAccountsList: (count) =>
            `**Συνδεδεμένοι Λογαριασμοί Overseerr (${count}):**`,
    },

    request: {
        typeLabel: "Τύπος περιεχομένου",
        typeMovie: "Ταινία",
        typeSeries: "Σειρά",
        modalTitle: "Αίτημα στο Plex",
        modalTitleWith: (title) => `Αίτημα: ${title}`,
        qualityLabel: "Ποιότητα (γράψε '4k' για 4K ή άφησε κενό)",
        qualityPlaceholder: "Άφησε κενό για 1080p, γράψε '4k' για 4K",
        seasonLabel: "Σεζόν για αίτημα (μόνο για σειρές)",
    },

    myRequests: {
        commandDescription: "Δες τα αιτήματά σου στο Overseerr",
        title: "📥 Τα Αιτήματά σου",
        linkedAs: (username) => `Συνδεδεμένος ως ${username}`,
        pendingStatus: (count) => `🟡 Εκκρεμή (${count})`,
        approvedStatus: (count) => `🔵 Εγκεκριμένα/Επεξεργασία (${count})`,
        availableStatus: (count) => `🟢 Διαθέσιμα (${count})`,
        declinedStatus: (count) => `🔴 Απορρίφθηκαν (${count})`,
        failedStatus: (count) => `⚠️ Απέτυχαν (${count})`,
        showingCount: (shown, total) =>
            `Εμφανίζονται ${shown} από ${total} αιτήματα`,
        showingRange: (start, end, total) =>
            `Εμφανίζονται ${start}-${end} από ${total} αιτήματα`,
        pageIndicator: (current, total) => `Σελίδα ${current}/${total}`,
        requestIdHint: "Οι αριθμοί πριν από κάθε τίτλο είναι τα IDs αιτημάτων του Overseerr.",
        cancelButton: "Ακύρωση",
        cancelButtonFor: (requestId) => `Ακύρωση #${requestId}`,
        previousPage: "Προηγούμενη",
        nextPage: "Επόμενη",
    },

    overseerrCommand: {
        description: "Διαχείριση ενσωμάτωσης Overseerr",
        linkDescription: "Σύνδεση χρήστη Discord με λογαριασμό Overseerr",
        linkUserOption: "Χρήστης Discord για σύνδεση",
        linkIdentifierOption: "Όνομα χρήστη Overseerr ή email Plex",
        unlinkDescription: "Αποσύνδεση χρήστη Discord από Overseerr",
        unlinkUserOption: "Χρήστης Discord για αποσύνδεση",
        statusDescription: "Έλεγχος κατάστασης σύνδεσης Overseerr",
        listDescription: "Λίστα με όλους τους συνδεδεμένους λογαριασμούς",
    },

    errors: {
        genericError: "❌ Προέκυψε σφάλμα κατά την επεξεργασία του αιτήματός σου.",
    },
};
