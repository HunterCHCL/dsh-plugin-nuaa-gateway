/**
 * NUAA gateway DSH bundle host entry.
 *
 * The implementation is split by feature under src/host/; this file only
 * re-exports the plugin contract DSH loads (apply, inject) and the test seam.
 */
export { apply, inject } from './src/host/plugin.js';
export { __testing } from './src/host/testing.js';
