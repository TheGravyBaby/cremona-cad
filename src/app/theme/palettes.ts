// every colour and stroke the drawing uses. A palette is a list of inks, any length, that a panel
// reads by position (`pal.ink(1)`) wrapping past the end, so a panel wanting two inks can take a
// palette of six. Each distinct part a panel draws takes its own ink, added here when the palette
// runs short; `faint(n)`, whole steps toward the canvas or away from it, only tells siblings of one
// part apart (the arcs of one bout, the turns of a spiral, a guide behind its subject), never
// stands in for another colour. Inks are picked for the night canvas; `theme.service.ts` remaps each into the band that
// reads by day. The names say where each palette was lifted from, not who may read it: a panel
// names any of them in `ThemeService.getPalette`
export interface Palette {
  name: string;
  inks: readonly string[];
}

// the trace grey for earlier work and construction, and the solve-failure red, belong to the
// theme rather than any palette, so they read the same whichever palette a panel took
export const NEUTRAL = '#868484';
export const ALERT = '#d62828';

// the canvas each mode draws on, pushed onto :root by the theme service; every ink is fitted
// against it
export const CANVAS = { night: '#191a1b', day: '#c9c3b1ff' } as const;

export const PALETTES = {
  classicCremona: {
    name: 'Classic Cremona',
    inks: ['#4d74a8', '#4d8660', '#ffdf75', '#d38032', '#C24B2E'],
  },
  iceAndFire: {
    name: 'Ice and Fire',
    inks: ['#7c95da', '#648f7b', '#e49338'],
  },
  // a plate held up to the lamp: four cool inks for the loops, one for the points
  lamplight: {
    name: 'Lamplight',
    inks: ['#5a82b3', '#4f9a94', '#8a7fb0', '#9bb07a', '#4b55e3'],
  },
  orchid: {
    name: 'Orchid',
    inks: ['#6450a1', '#64ac70', '#d6b78e', '#e49338'],
  },
  stones: {
    name: 'Stones',
    inks: ['#80719e', '#5a82b3', '#648f7b', '#c57453'],
  },
  varnish: {
    name: 'Varnish',
    inks: ['#80719e', '#e2bd9f', '#d0803f', '#b4473c'],
  },
} as const satisfies Record<string, Palette>;

export type PaletteId = keyof typeof PALETTES;


// the toolbox's own colours: the pen a new shape is stamped with, the preview of a shape being
// drawn, and the selection, snap and grabber marks over it. Fixed in both modes, since a pen
// colour is saved into the shape and the marks sit over shapes of any colour
export const CANVAS_COLORS = {
  pen: '#1d4ed8',
  sectionAlt: '#93c5fd',
  preview: '#2563eb',
  snap: '#16a34a',
  selection: '#f59e0b',
  grabberStroke: '#78350f',
  highlighter: '#fde047',
} as const;

// a plate's thickness map, after Loen's but inverted: wood under 2 mm is a pale glow, and the thick
// runs teal through blue to a deepening violet, so darker reads as thicker. The millimetres are a
// violin's; a larger size class stretches them as its edge thickens, so two maps of one class
// compare. Fixed in both modes, since a remapped stop would read as another thickness
export const THICKNESS_SCALE = [
  { mm: 1.6, color: '#d9f2e2' },
  { mm: 2.0, color: '#8fdab6' },
  { mm: 2.5, color: '#3db8a6' },
  { mm: 3.0, color: '#3fa2c6' },
  { mm: 3.5, color: '#5f87d6' },
  { mm: 4.5, color: '#7d6cc6' },
  { mm: 5.5, color: '#6e4fa6' },
] as const;

// how far each part of a plate moves in a mode, even steps from the furthest one way, through the
// ground that stays still, to the furthest the other. Fixed in both modes, being drawn on paper
export const MOTION_SCALE = [
  '#1f5fc4', '#497ccd', '#7299d5', '#9cb5de', '#c5d2e6',
  '#efefef',
  '#e7c9c9', '#e0a2a2', '#d87c7c', '#d15555', '#c92f2f',
] as const;

// the bulk SVG's machine codes, not a theme: the laser maps each pure colour to a power setting and
// cuts only strokes no wider than 0.01px, 0.0026mm. cut1 goes through first, the holes inside a piece,
// cut2 after it, the piece's outline, so nothing is cut out before its holes are; etch marks the
// surface, and guide is the size box. In mm, the sheet's user unit
export const LASER = {
  cut1: '#000000',
  cut2: '#0000ff',
  etch: '#ff0000',
  guide: '#00ff00',
  hairline: .1,
} as const;

// the printed sheets, the schematic and the scaled drawings: paper, not a theme, so the same in both
// modes. Two inks, the instrument's red and one warm near-black for everything said about it; two
// line weights and one dash, in mm on the paper
export const SHEET = {
  subject: '#B5371F',
  note: '#2A2320',
  heavy: 0.35,
  light: 0.14,
  dash: '1.5 1',
} as const;

// stroke widths in screen px, every render drawing non-scaling. trace is a cut line (bouts, corners,
// f-hole contours), guide a reference drawn beside one (purfling, insets), section the curves in the
// arching section views, focusHalo the halo behind a focused arc or point
export const STROKE_WEIGHT = {
  trace: 2,
  guide: 2,
  section: 2,
  focusHalo: 12,
} as const;

// dash patterns in screen px. hidden is a line behind the surface or a failed solve, guide a
// placement line laid across the drawing, fine a short reference drop, preview the toolbox's
// in-progress shapes and dashed strokes, construction the toolbox's radii and chords
export const DASH = {
  hidden: '4 4',
  guide: '6 6',
  fine: '2 2',
  preview: '4 3',
  construction: '2 4',
} as const;
