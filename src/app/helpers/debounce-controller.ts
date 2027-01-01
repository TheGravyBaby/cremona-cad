const STEP_COALESCE_MS = 150;

export class DebounceController {
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private skipDebounce = false;
  // set only by an arrow-key step and survives clearImmediate(): a single nudge stays instant
  private stepBypass = false;
  // A spinner click whose bypass clearImmediate() withdrew. Still a step the user is watching, so it
  // waits only long enough to coalesce a burst of clicks, not the full typing delay.
  private withdrawnStep = false;
  private destroyed = false;

  constructor(private readonly postRun?: () => void) {}

  markImmediateFromKey(event: KeyboardEvent): void {
    const onPoint = event.target instanceof Element && !!event.target.closest('[data-xy-point]');
    const isStep = event.key === 'ArrowUp' || event.key === 'ArrowDown'
      || (onPoint && (event.key === 'ArrowLeft' || event.key === 'ArrowRight'));
    this.skipDebounce = isStep;
    if (isStep) this.stepBypass = true;
  }

  markImmediateFromMouse(event: MouseEvent): void {
    const target = event.target as HTMLInputElement | null;
    this.skipDebounce = !!target && 
    (
      target.tagName === 'INPUT' 
      || target.type === 'number' 
      || target.type === 'button' 
      || target.tagName === 'SELECT' 
      || target.tagName === 'SECTION'
    );
  }

  /** Force the very next call to run() to execute synchronously, bypassing the debounce delay. */
  markImmediate(): void {
    this.skipDebounce = true;
  }

  // withdraws the bypass an arrow key or mousedown set, for a caller whose run is slow enough that a
  // held key should coalesce into one recompute
  clearImmediate(): void {
    this.withdrawnStep = this.skipDebounce;
    this.skipDebounce = false;
  }

  run(fn: () => void, delay = 1000): void {
    if (this.destroyed) return;

    if (this.skipDebounce || this.stepBypass) {
      this.skipDebounce = false;
      this.stepBypass = false;
      fn();
      this.postRun?.();
      return;
    }

    if (this.withdrawnStep) {
      this.withdrawnStep = false;
      delay = Math.min(delay, STEP_COALESCE_MS);
    }

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.destroyed) return;
      fn();
      this.postRun?.();
    }, delay);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }
}