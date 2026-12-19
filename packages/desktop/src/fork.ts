/**
 * What makes this fork's desktop build a separate app from the official Paseo.
 * Its packaged name and bundle id live in electron-builder.fork.yml and must match.
 */

/** Names the app and its user-data folder, so it runs beside an installed Paseo. */
export const FORK_APP_NAME = "Plaion";

/** The release feed is upstream's, and an update from it would replace the fork with Paseo. */
export const FORK_APP_UPDATES_ENABLED = false;
