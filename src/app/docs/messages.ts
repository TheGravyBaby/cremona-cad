import { error, info, warn } from '../shared/message-emitter';

// Every message the app pops up for the maker: the failures a solver returns, and the conditions
// emitted straight to the message centre with their severity and chip title.
//
// How a message reads:
// - Name one field per sentence, as its label reads in the panel ("the U3 corner radius"). If a
//   second field matters, it gets its own sentence.
// - Say what is wrong with that field (too small, too large, missing), then what to do, with a
//   limit when the solver knows one. Don't explain the geometry behind it.
// - Open with the section the field sits in ("Upper corner: "); the chip title names the panel.
//   When the field sits on another panel, open with that panel's name instead.
// - Use plain words: "draw", not "solve". Every message is a full sentence and ends in a full stop.

function mm(value: number): string {
  return `${value.toFixed(1)} mm`;
}

function amount(value: number, unit: 'mm' | '%' | '°'): string {
  return unit === 'mm' ? mm(value) : `${+value.toFixed(1)}${unit}`;
}

// "the height", but "a point's height" and "every station" stand as they are
function noun(field: string): string {
  return /^(a|an|every|each) /.test(field) ? field : `the ${field}`;
}

export function fillEveryField(section: string): string {
  return `${section}: fill in every field.`;
}

export function cannotDraw(section: string): string {
  return `${section} can't be drawn from these numbers.`;
}

export function drawFirst(section: string, part: string): string {
  return `${section}: draw the ${part} first.`;
}

export function needsValue(section: string, field: string): string {
  return `${section}: ${noun(field)} needs a value.`;
}

export function needsAboveZero(section: string, field: string): string {
  return `${section}: ${noun(field)} needs a value above 0.`;
}

export function needsZeroOrMore(section: string, field: string): string {
  return `${section}: ${noun(field)} needs a value of 0 or more.`;
}

// limits round to the tenth on the side that works when typed back in
export function tooSmall(section: string, field: string, min?: number, unit: 'mm' | '%' | '°' = 'mm'): string {
  return `${section}: ${noun(field)} is too small. ` + (min !== undefined ? `Make it at least ${amount(Math.ceil(min * 10 - 1e-6) / 10, unit)}.` : 'Make it larger.');
}

export function tooLarge(section: string, field: string, max?: number, unit: 'mm' | '%' | '°' = 'mm'): string {
  return `${section}: ${noun(field)} is too large. ` + (max !== undefined ? `Keep it under ${amount(Math.floor(max * 10 + 1e-6) / 10, unit)}.` : 'Make it smaller.');
}

export function needsWholeNumber(section: string, field: string): string {
  return `${section}: ${noun(field)} needs a whole number, 1 or more.`;
}

export function outOfRange(section: string, field: string, min: number, max: number, unit: 'mm' | '%' | '°'): string {
  return `${section}: ${noun(field)} is out of range. Keep it between ${amount(min, unit)} and ${amount(max, unit)}.`;
}

export function tooFarFromZero(section: string, field: string): string {
  return `${section}: ${noun(field)} is too far from 0. Bring it closer to 0.`;
}

export function tooFarBelowZero(section: string, field: string): string {
  return `${section}: ${noun(field)} is too far below 0. Bring it back toward 0.`;
}

export function takeoffTooFarBelowZero(section: string): string {
  return `${section}: a takeoff is too far below 0. Bring it back toward 0.`;
}

export function takeoffOutOfRange(): string {
  return 'Fluting: a takeoff is out of range. Bring it back toward 0.';
}

export function cBoutTakeoffsOverlap(): string {
  return 'Fluting: the two C bout takeoffs overlap. Make one of them smaller.';
}

export function tooFarFrom(section: string, field: string, other: string, target: number, unit: 'mm' | '%' | '°' = 'mm'): string {
  return `${section}: ${noun(field)} is too far from ${noun(other)}. Bring it closer to ${amount(target, unit)}.`;
}

export function ribHeightsTooFarApart(max: number): string {
  return `Ribs: the upper and lower rib heights are too far apart. Keep them within ${mm(max)} of each other.`;
}

export function archKink(section: string, end: string): string {
  return `${section}: the arch has a kink at the ${end} end. Move the point nearest that end.`;
}

const KINK_REMEDY = {
  cycloid: 'Make the curtate smaller.',
  catenary: 'Make the arch lower, or the fluting deeper.',
  spline: 'Move the outermost points inward.',
};

export function crossArchKink(section: string, type: keyof typeof KINK_REMEDY, kink: number, y: number): string {
  return `${section}: the arch has a kink where it meets the fluting, up to ${amount(kink, '°')} at ${mm(y)} up the body. ${KINK_REMEDY[type]}`;
}

export function pointOnJoint(section: string): string {
  return `${section}: a point sits on the centre joint. Move it at least 1% away from 50%.`;
}

export function stationsOverlap(section: string, y: number): string {
  return `${section}: two stations sit at ${mm(y)}. Move one of them.`;
}

// `shrink` is the field that makes the room
export function leftOut(section: string, part: string, plural = false, shrink?: string): string {
  return `${section}: there's no room for the ${part}, so ${plural ? 'they are' : 'it is'} left out.` + (shrink ? ` Make the ${shrink} smaller.` : '');
}

export function mouldInPieces(): string {
  return 'Mould: the blocks cut the mould into separate pieces. Bring the corner blocks back over the tips, or make the blocks smaller.';
}

export function fourPointRadii(): string {
  return 'Volute: fill in every radius, each at least as large as the one before it.';
}

export function spiralCannotDraw(style: string): string {
  return `Volute: the ${style} spiral can't be drawn at this eye radius. Try another radius.`;
}

export function spiralTooShort(): string {
  return 'Volute: the spiral is too short. Give it more turns.';
}

export function marksPastBoard(semitones: number[]): string {
  let many = semitones.length > 1;
  return `Position marks: semitone${many ? 's' : ''} ${semitones.join(', ')} ${many ? 'fall' : 'falls'} past the end of the board, so ${many ? 'they are' : 'it is'} left out.`;
}

export function barNeedsEnds(): string {
  return 'Bass bar shape: add a point at 0% and one at 100%.';
}

export function barOffTop(): string {
  return 'Bass bar position: the bar runs off the top. Make it shorter, or bring the X offset in.';
}

export function barOutsideFholes(): string {
  return 'Bass bar position: the bar must sit between the f-holes without touching them. Change the X offset or the angle.';
}

export function barTooShallow(): string {
  return 'Bass bar shape: the bar is too shallow at the marked points. Increase the depth near them.';
}

export function liningMissesBlock(): string {
  return 'Lining: the lining is too thick for a corner block, so the block is left square. Make it thinner.';
}

export function pickOffBoundary(): void {
  error('Graduation: that spot is outside the graduation boundary. Click inside it.', 'Add by Click');
}

export function pickTooClose(clearance: number): void {
  error(`Graduation: that spot is too close to another point. Keep at least ${mm(clearance)} away.`, 'Add by Click');
}

export function graduateFirst(plate: string): string {
  return `Mesh: graduate the ${plate} first.`;
}

export function garlandOpen(): string {
  return "Graduation: the linings and blocks don't join up under the plate.";
}

export function blockOffRibs(): string {
  return "Mesh: a block doesn't sit flat against the ribs. Resize it on the Mould panel.";
}

export function leftOutOfMesh(section: string, part: string): string {
  return `${section}: the ${part} isn't drawn, so it is left out of the mesh.`;
}

export function elementFolded(at: { x: number; y: number }): string {
  return `Mesh: an element folds over at x ${at.x.toFixed(0)}, y ${at.y.toFixed(0)}. Change the element size.`;
}

export function wrongBit(job: string, shape: string): string {
  return `Bit: ${job} needs a ${shape} bit.`;
}

export function noFeeds(): string {
  return 'Bit: this bit has no feeds. Pick another bit.';
}

export function bitCantFollow(part: string): string {
  return `Bit: the bit is too large to follow the ${part}. Pick a smaller bit.`;
}

export function sheetTooSmall(width: number, length: number): string {
  return `Sheet: the sheet is too small. Make it at least ${Math.ceil(width)} × ${Math.ceil(length)} mm.`;
}

export function carvedOffBlank(sides: string): string {
  return `Blank: the carved area runs off the blank by ${sides}. Make the blank larger.`;
}

export function tooThinBy(section: string, part: string, by: number): string {
  return `${section}: the ${part} is ${mm(by)} too thin. Make it thicker.`;
}

export function tooFewTabs(name: string, count: number): string {
  return `${name}: there's no room for ${count} tabs. Use fewer.`;
}

export function holeForOtherBit(n: number): string {
  return `Alignment hole ${n}: it's drawn for a different bit. Match the bit diameter on the Mould panel.`;
}

export function fholeOffBody(parts: string[]): string {
  if (parts.length === 3) return 'F-hole Placement: the whole f-hole has left the instrument, and was last seen heading for Brescia. Bring it back onto the top.';
  return `F-hole Placement: the ${parts.join(' and the ')} ${parts.length > 1 ? 'have' : 'has'} gone over the edge of the instrument. Stradivari tried a lot of things, but never this. Bring ${parts.length > 1 ? 'them' : 'it'} back onto the top.`;
}

export function tipPastStem(section: string, eye: string): string {
  return `${section}: the tip is past the edge of the stem. Shorten the wing, or move the ${eye} away from the stem.`;
}

export function eyeOverLip(eye: string): string {
  return `F-holes: the ${eye} sits over the cradle's lip. Make the lip narrower.`;
}

export function fenceCoversProfile(): string {
  return 'Harness: the fence covers the whole profile. Move the fence.';
}

export function noMarks(): string {
  return 'Dev Fingerboard: there are no position marks to cut.';
}

export function noInlayLayer(): string {
  return "Layer: there's no inlay layer. Add one on the Dev Fingerboard panel.";
}

export function emptyLayer(): string {
  return 'Layer: nothing is drawn on this layer.';
}

export function drawingOffBoard(skirt: number): string {
  return `Layer: the drawing runs more than ${mm(skirt)} past the board. Keep it on the board.`;
}

export function openLines(count: number): string {
  return `Layer: ${count} line${count === 1 ? " isn't a closed shape" : "s aren't closed shapes"}. Join the ends, or cut the layer as Follow.`;
}

export function nestedShapes(): string {
  return 'Layer: a shape sits inside another. Move the inner shape to a layer of its own.';
}

export function centerCornersOverlap(section: string): string {
  return `${section}: the C2 and C1 corner radii are too large to leave room for C0. Make one of them smaller.`;
}

export function cornerRadiiMatch(section: string, second: string, first: string): string {
  return `${section}: the ${second} radius is the same as the ${first} corner radius. Change one of them, or turn Compound off.`;
}

export function cornerInLine(section: string): string {
  return `${section}: the corner X leaves the viol corner no curve. Change it slightly.`;
}

export function boutsOverlap(section: string): string {
  return `${section}: the upper and lower radii are too large for the body length. Make one of them smaller.`;
}

export function violNeckTooWide(section: string, by: number): string {
  return `${section}: the viol neck is ${mm(by)} too wide. Narrow the neck, or reduce the V0 radius or sweep.`;
}

export function imageLinkFailed(): void {
  warn(
    'Nothing loaded from that address. It has to be a direct link to an image file — the one '
    + 'behind "Copy image address", not the page it sits on.',
    'Image link failed',
  );
}

export function imageAlreadyPlaced(label: string, selected: boolean): void {
  info(
    `That image is already placed, as ${label}` + (selected
      ? ', and is now selected.'
      : '. It is locked or hidden on this panel; the reference image list can unlock it or show it here.'),
    'Image already placed',
  );
}

export function imageResized(from: { width: number; height: number } | null, to: { width: number; height: number }): void {
  info(
    (from
      ? `Reference image scaled from ${from.width} × ${from.height} to ${to.width} × ${to.height} px. `
      : 'Reference image recompressed. ') +
    'Full-resolution images fill the browser\'s working store and bloat the saved file; ' +
    'scale the placed image to real dimensions as usual.',
    'Image resized',
  );
}

export function layerLocked(action: string): void {
  warn('The active layer is locked — unlock it or switch layers first.', action);
}

export function backgroundSuppressionUnavailable(): void {
  warn(
    "This image's source doesn't allow the browser to read its pixels, so its background can't "
    + 'be faded. The image still displays normally.',
    'Background suppression unavailable',
  );
}

export function importEmpty(fileName: string): void {
  warn(`Nothing in ${fileName} could be read as a shape.`, 'Import');
}

export function storageFull(): void {
  error(
    'Your browser\'s storage is full, so this design is no longer being kept while the tab ' +
    'is open. Save it to keep it. Large reference images are the usual cause.',
    'Storage full', true,
  );
}

export function copiedToClipboard(label: string, chars: number): void {
  info(`${label} copied to clipboard (${chars} chars). Also logged to the console.`, 'Debug', 4000);
}

export function fileNotRecipe(): void {
  error("That file isn't a recipe this one can open.", 'Load Recipe');
}

export function fileNotSaved(name: string): void {
  error(`Couldn't write ${name}.`, 'Save Recipe');
}

export function clipboardUnavailable(label: string): void {
  error(`Could not reach the clipboard. ${label} is in the console instead.`, 'Debug');
}

const unexpectedErrorMessages = [
  'Stradivari never had this problem.',
  'A circle walked into a bar and nothing intersected.',
  "These are not the curves you're looking for.",
  "It's gonna be okay.",
  'Back to the drafting board.',
  'Perhaps we should just use paper.',
  "Surely you can't expect the math to be perfect every time.",
];
let unexpectedErrorIndex = 0;

export function unexpectedError(): void {
  error(unexpectedErrorMessages[unexpectedErrorIndex % unexpectedErrorMessages.length], 'An Error Occurred :[');
  unexpectedErrorIndex++;
}
