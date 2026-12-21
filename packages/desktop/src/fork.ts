/**
 * What makes this fork's desktop build a separate app from the official Paseo.
 * Its packaged name and bundle id live in electron-builder.fork.yml and must match.
 */

/** Names the app and its user-data folder, so it runs beside an installed Paseo. */
export const FORK_APP_NAME = "Plaion";

/** Updates come from the fork's releases. Upstream's would replace Plaion with Paseo. */
export const FORK_RELEASE_REPOSITORY = { owner: "MrPand-21", repo: "paseo" } as const;
