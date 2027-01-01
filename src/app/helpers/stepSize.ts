const BASE_STEP = 1;
const SHIFT_STEP = 10;
const FINE_STEP = 0.1;

// 1 plain, 10 Shift, 0.1 Ctrl or Cmd. not Alt, which collides with OS and browser bindings
export function stepAmountForKey(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): number {
  if (e.shiftKey) return SHIFT_STEP;
  if (e.ctrlKey || e.metaKey) return FINE_STEP;
  return BASE_STEP;
}
