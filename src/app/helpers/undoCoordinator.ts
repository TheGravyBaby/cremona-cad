import { Injectable, signal } from '@angular/core';

// each history restores its own state; the coordinator only says when
export interface Undoable {
  readonly id: string;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  undo(): void;
  redo(): void;
}

// one timeline over all sources: a stack of source ids, pushed by notify(), so Ctrl+Z hits the most
// recent. holds no snapshots
@Injectable({ providedIn: 'root' })
export class UndoCoordinator {
  private sources = new Map<string, Undoable>();
  private undoLog: string[] = [];
  private redoLog: string[] = [];

  private readonly _canUndo = signal(false);
  private readonly _canRedo = signal(false);
  readonly canUndo = this._canUndo.asReadonly();
  readonly canRedo = this._canRedo.asReadonly();

  /** Registers a source; returns an unregister fn that also drops its tokens from both logs, for
   * a source (like a per-recipe component) that comes and goes across the app's lifetime. */
  register(source: Undoable): () => void {
    this.sources.set(source.id, source);
    return () => {
      this.sources.delete(source.id);
      this.reset(source.id);
    };
  }

  /** Call right after a source pushes a new entry onto its own local history. Clears the global
   * redo log, same as a fresh edit clears forward history locally. */
  notify(sourceId: string): void {
    this.undoLog.push(sourceId);
    this.redoLog = [];
    this.refresh();
  }

  /** Drops every token belonging to a source whose local history was reset or discarded (a file
   * load, a template load, unregistering) — those tokens no longer point at anything undoable. */
  reset(sourceId: string): void {
    this.undoLog = this.undoLog.filter(id => id !== sourceId);
    this.redoLog = this.redoLog.filter(id => id !== sourceId);
    this.refresh();
  }

  undo(): void {
    const id = this.undoLog.pop();
    if (id === undefined) return;
    const source = this.sources.get(id);
    if (source?.canUndo) {
      source.undo();
      this.redoLog.push(id);
    }
    this.refresh();
  }

  redo(): void {
    const id = this.redoLog.pop();
    if (id === undefined) return;
    const source = this.sources.get(id);
    if (source?.canRedo) {
      source.redo();
      this.undoLog.push(id);
    }
    this.refresh();
  }

  private refresh(): void {
    this._canUndo.set(this.undoLog.length > 0);
    this._canRedo.set(this.redoLog.length > 0);
  }
}
