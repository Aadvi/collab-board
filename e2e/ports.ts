/** The shared test server. Kept apart from `npm run dev:server` (8787). */
export const E2E_PORT = 8790;
/** A second server that the persistence tests stop and restart themselves. */
export const RESTART_PORT = 8792;
/** A server with shortened expiry and demo-reset timings. */
export const LIMITS_PORT = 8794;
