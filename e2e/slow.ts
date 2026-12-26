/**
 * How much longer things may take in CI, which draws the map without a graphics
 * card, two tests at a time: opening a story has taken from 5 to 33 seconds.
 */
export const SLOW = process.env.CI ? 3 : 1;
