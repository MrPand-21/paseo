/**
 * What makes this fork's desktop build a separate app from the official Paseo.
 * Its bundle id and packaging live in electron-builder.fork.yml.
 */

/** Names the app and its user-data folder, so it runs beside an installed Paseo. */
export const FORK_APP_NAME = "Paseo Fork";

/** The release feed is upstream's, and an update from it would replace the fork with Paseo. */
export const FORK_APP_UPDATES_ENABLED = false;
