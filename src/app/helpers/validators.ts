import { Circle, Pt } from "../models/types";
import { error } from "../shared/message-emitter";
import { cannotDraw, fillEveryField, unexpectedError } from '../docs/messages';

export function isOutOfRange(value: number, min: number, max = Infinity): boolean {
    return value < min || value > max;
}

/** Titles carry the field, because titles are identity: messages dedupe by them and a dismissed
 * one collapses to a chip under them. A shared title made every clamp look like the same problem,
 * so two bad fields showed as one and the later text overwrote the earlier. */
function fieldTitle(key: string): string {
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return `Invalid ${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

export function clampParam(
    params: any,
    key: keyof typeof params,
    min: number,
    max = Infinity,
    tooSmallMsg?: string,
    tooBigMsg?: string,
): boolean {
    const val = params[key] as number;
    if (val < min || val > max) {
        const clamped = Math.min(Math.max(val, min), max);
        (params[key] as number) = clamped;
        const title = fieldTitle(String(key));
        if (val < min && tooSmallMsg) error(tooSmallMsg, title);
        if (val > max && tooBigMsg) error(tooBigMsg, title);
        return true;
    }
    return false;
}

export function safeRun(fn: () => void): void {
    try {
        fn();
    } catch (e: any) {
        unexpectedError();
        console.error(e)
    }
}

// a calc split into independent sections reports what it couldn't solve rather than throwing,
// so the rest still draws. a section returns a failure for a case it can name, else null; a
// throw becomes a generic one. `unsolved` is what the renderer must skip, `circles`/`segments`/
// `points` the constraint the failed step was trying to meet, drawn so the gap is visible
export interface SolveFailure<K extends string = string> {
  message: string;
  unsolved: K[];
  // the param to blame, as `fHoleContours.U3R`. Its box goes red
  field?: string;
  circles: Circle[];
  segments: [Pt, Pt][];
  points?: Pt[];
}

export function solveSection<K extends string>(
  failures: SolveFailure<K>[],
  section: string,
  unsolved: K[],
  run: () => SolveFailure<K> | null,
): void {
  try {
    let failure = run();
    if (failure) failures.push(failure);
  } catch (e) {
    console.error(e);
    failures.push({ message: cannotDraw(section), unsolved, circles: [], segments: [] });
  }
}

export function buildMiss<K extends string>(message: string, unsolved: K[], points?: Pt[]): SolveFailure<K> {
  return { message, unsolved, circles: [], segments: [], points };
}

// a field cleared mid-edit fails its own section rather than drawing NaN
export function buildBlankMiss<K extends string>(section: string, unsolved: K[], values: number[]): SolveFailure<K> | null {
  if (values.every(Number.isFinite)) return null;
  return buildMiss(fillEveryField(section), unsolved);
}

// thrown by a solver when a part can't be drawn. The circles, segments and points are what wouldn't meet
export class DraftError extends Error {
  constructor(message: string, readonly field: string, readonly circles: Circle[] = [], readonly segments: [Pt, Pt][] = [], readonly points: Pt[] = []) {
    super(message);
  }
}

// what a solver's catch puts on its failures. Anything but a DraftError is a bug, so it is logged
export function readFailure(e: unknown, part: string): SolveFailure {
  if (e instanceof DraftError) return { message: e.message, unsolved: [part], field: e.field, circles: e.circles, segments: e.segments, points: e.points };
  console.error(e);
  return { message: cannotDraw(part), unsolved: [part], circles: [], segments: [] };
}

// a cleared box leaves a null in the params, which the math would read as 0
export function needFields(section: string, path: string, fields: object): void {
  for (let [name, value] of Object.entries(fields)) {
    if (!Number.isFinite(value)) throw new DraftError(fillEveryField(section), `${path}.${name}`);
  }
}

// two parts can fail for the same reason, which is only worth saying once
export function reportFailures(failures: SolveFailure[], title: string): void {
  if (failures.length) error([...new Set(failures.map(f => f.message))].join('\n'), title);
}
