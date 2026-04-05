/**
 * Tests for mediaRequestModal.js
 */

const {buildRequestModal} = require("../src/utils/mediaRequestModal");

describe("Media Request Modal Builder", () => {
    test("creates movie modal with expected customId", () => {
        const modal = buildRequestModal("550", "movie", "Fight Club");

        expect(modal.data.custom_id).toBe("request_modal_movie_550");
        expect(modal.data.title).toContain("Fight Club");
    });

    test("creates tv modal with expected customId", () => {
        const modal = buildRequestModal("1396", "tv", "Breaking Bad");

        expect(modal.data.custom_id).toBe("request_modal_tv_1396");
        expect(modal.data.title).toContain("Breaking Bad");
    });

    test("uses generic title when no title is provided", () => {
        const modal = buildRequestModal("550", "movie", null);

        expect(modal.data.title).toBe("Request on Plex");
    });

    test("includes optional quality input", () => {
        const modal = buildRequestModal("550", "movie", "Fight Club");

        const qualityInput = modal.components[0].components[0];
        expect(qualityInput.data.custom_id).toBe("quality");
        expect(qualityInput.data.required).toBe(false);
        expect(qualityInput.data.max_length).toBe(3);
    });
});
