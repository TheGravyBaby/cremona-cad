// Tool mnemonics: pressing the key activates the group's first variant, or
// advances to the next one in the list on repeated presses. Each cycle runs in
// palette order — tool-hotkeys.spec.ts holds it to tool-registry.ts.
//
// Shared between draft-canvas.ts (which owns keyboard capture and actually
// dispatches these) and tool-palette.ts (which only reads HOTKEY_LETTER_BY_TOOL
// to show a tooltip hint) — kept in one file so the two can't drift apart.
export const HOTKEY_TOOL_CYCLE: Record<string, string[]> = {
  KeyL: ['line', 'polyline', 'line-tangent', 'line-perpendicular'],
  KeyD: ['dimension', 'angle', 'curve-length'],
  KeyA: ['arc', 'arc-start', 'arc-ends-center', 'arc-through', 'arc-tangent', 'arc-chain', 'join-arc'],
  KeyC: ['circle', 'polygon-3', 'polygon-4', 'polygon-5', 'polygon-6', 'polygon-8'],
  KeyR: ['rect', 'right-triangle'],
  KeyH: ['batten', 'catenary', 'cycloid'],
  KeyS: ['section'],
  KeyK: ['ticks', 'curve-ticks'],
  KeyT: ['text'],
  KeyP: ['point'],
  // Not KeyF: that's already Fit-to-view (see draft-canvas.ts's onKeyDown) — matches the
  // Photoshop/Illustrator/Procreate convention of B for the brush/freehand tool instead.
  KeyB: ['freehand'],
  KeyE: ['eraser'],
  KeyO: ['offset'],
  KeyM: ['move']
};

// Reverse of the above (tool id -> its group's letter), for tooltip hints.
export const HOTKEY_LETTER_BY_TOOL: Record<string, string> = Object.fromEntries(
  Object.entries(HOTKEY_TOOL_CYCLE)
    .flatMap(([code, ids]) => ids.map(id => [id, code.replace('Key', '')])),
);
