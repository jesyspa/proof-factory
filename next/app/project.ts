// The angle of the picture. The room is seen tilted: a height goes straight
// up the picture, so a thing's front shows under its top and text stays
// upright. Everything that turns a height into a place on the board uses `rise`.
const DECK = 80; // a deck's height, in world units
const TILT = 0.62; // how far up the picture one unit of height goes
export const RISE = Math.round(DECK * TILT);
export const rise = (decks: number) => decks * RISE;
