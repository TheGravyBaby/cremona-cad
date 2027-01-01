import { storageFull } from '../docs/messages';

// per-tab copy of the in-progress design (recipe, open panel, view toggles, sides, toolbox shapes) — sessionStorage,
// so each tab is its own workspace but closing it discards the work. saving to disk is the only durable copy.

export const RECIPE_KEY = 'recipeData';
export const PANEL_KEY = 'openPanel';
export const VIEW_FLAGS_KEY = 'viewFlags';
// the side last on show, shared by the panels that take sides
export const SIDE_KEY = 'side';
export const SELECTED_RECIPE_KEY = 'selectedRecipe';

let quotaWarned = false;

// reports a full store once per session. quota is the likely failure (inlined reference images pass
// ~5MB), and silence would mean the design stops being kept
export function writeWorkingState(key: string, value: string): void {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    if (quotaWarned) return;
    quotaWarned = true;
    storageFull();
  }
}

export function readWorkingState(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function clearWorkingState(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // nothing useful to do — a store that won't delete also won't have been written
  }
}
