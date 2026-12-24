const {getRequestState, isCancellable, isRequestAvailable} = require("../src/utils/requestStatus");

describe("request status helpers", () => {
    test.each([
        ["pending", {status: 1, media: {status: 2}}],
        ["approved", {status: 2, media: {status: 3}}],
        ["available", {status: 2, media: {status: 5}}],
        ["available", {status: 5, media: {status: 5}}],
        ["declined", {status: 3, media: {status: 5}}],
        ["failed", {status: 4, media: {status: 1}}],
    ])("state is %s", (state, request) => {
        expect(getRequestState(request)).toBe(state);
        expect(isCancellable(request)).toBe(["pending", "approved"].includes(state));
    });

    test("a new season isn't available just because the show is", () => {
        expect(
            isRequestAvailable({
                status: 2,
                seasons: [{seasonNumber: 4, status: 2}],
                media: {status: 5, seasons: [{seasonNumber: 1, status: 5}, {seasonNumber: 4, status: 3}]},
            })
        ).toBe(false);
    });

    test("uses the show status when the request list leaves out the seasons", () => {
        const request = {status: 2, seasons: [{seasonNumber: 1, status: 2}], media: {status: 5}};
        expect(isRequestAvailable(request)).toBe(true);
        expect(isRequestAvailable({...request, media: {status: 3}})).toBe(false);
    });

    test("uses the 4K status for requests on a separate 4K server", () => {
        expect(isRequestAvailable({status: 2, is4k: true, media: {status: 5, status4k: 3}})).toBe(false);
        expect(isRequestAvailable({status: 2, is4k: true, media: {status: 3, status4k: 5}})).toBe(true);
    });
});
