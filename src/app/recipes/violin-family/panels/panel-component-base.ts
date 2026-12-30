import { Directive, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { showFieldHelp } from '../../../docs/field-help';
import { nearestFraction } from '../../../helpers/nearestFraction';
import { safeRun, SolveFailure } from '../../../helpers/validators';
import { readWorkingState, SIDE_KEY, writeWorkingState } from '../../../helpers/workingStorage';
import { Side } from '../../../models/types';
import { SideMode } from '../../../shared/side-picker';
import { PanelPalette } from '../../../theme/theme.service';
import { isMirrored, leftSide, setMirrored, SidedStage } from '../violin-family-sides';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyViewFlags } from '../violin-family-types';

// What every panel does the same way: takes the params and flags, redraws on a field's edit and on
// its focus, and hands the shell its layers. What a panel knows about the violin stays in the panel.

@Directive()
export abstract class PanelComponentBase<HighlightKey = never, Ratios extends object = Record<never, never>> implements OnInit {
  @Input({ required: true }) params!: ViolinFamilyParams;
  @Input({ required: true }) flags!: ViolinFamilyViewFlags;
  @Output() drawn = new EventEmitter<RenderLayer[]>();
  @Output() edit = new EventEmitter<void>();

  protected abstract readonly pal: PanelPalette;
  protected readonly showFieldHelp = showFieldHelp;

  // held as a key rather than the arc or point: every solve builds new arcs
  highlightedPart: { key: HighlightKey; color: string } | null = null;
  ratios: Partial<Ratios> = {};

  // what the last draw couldn't solve of the values on show
  protected shownFailures: SolveFailure[] = [];

  // the paper scales renderSheetMarks draws a panel's measurements at, by how much of the instrument
  // the canvas opens on, so the figures come up much the same height on every panel and every size
  protected get headScale(): number { return this.params.body.height / 355; }
  protected get bodyScale(): number { return this.params.body.height / 180; }
  protected get instrumentScale(): number { return this.params.body.height / 120; }

  isFailed(field: string): boolean {
    return this.shownFailures.some(f => f.field === field);
  }

  protected abstract buildCanvasLayers(): RenderLayer[];

  // messages for what didn't solve, raised once the edit settles rather than on every keystroke
  abstract reportSolveFailures(): void;

  ngOnInit(): void {
    this.drawCanvas();
    safeRun(() => this.reportSolveFailures());
  }

  // the shell calls this too, when the theme, a view toggle or an undo has changed the picture
  drawCanvas(): void {
    safeRun(() => this.drawn.emit(this.buildCanvasLayers()));
  }

  // every field calls this: the shell seeds the stage and schedules the commit (the undo entry, the
  // session write, reportSolveFailures()) for when the typing stops, and the picture catches up now
  recordEditAndRedraw(): void {
    this.edit.emit();
    this.drawCanvas();
  }

  highlightPart(key: HighlightKey, color = ''): void {
    this.highlightedPart = { key, color };
    this.drawCanvas();
  }

  clearHighlight(): void {
    this.highlightedPart = null;
    this.drawCanvas();
  }

  formatRatio(key: keyof Ratios): string {
    let value = this.ratios[key];
    return Number.isFinite(value) ? nearestFraction(value as number) : '–';
  }
}

// a panel whose stage can hold the left side apart from the right. Its template binds the picker to
// `sideMode` and `pickSide()`, and its fields to `sideFields`
@Directive()
export abstract class SidedPanelBase<Stage extends SidedStage, HighlightKey = never, Ratios extends object = Record<never, never>> extends PanelComponentBase<HighlightKey, Ratios> {
  protected abstract readonly stage: Stage;
  private pickedSide: Side = 'right';

  // a panel is built anew each time it opens, so the side last on show is kept for the tab, one for
  // every panel that takes sides
  override ngOnInit(): void {
    if (readWorkingState(SIDE_KEY) === 'left') this.pickedSide = 'left';
    super.ngOnInit();
  }

  // read off the params, so an undo or a new file moves the picker with it
  get sideMode(): SideMode {
    return isMirrored(this.params) ? 'mirror' : this.pickedSide;
  }

  // the stage's own values for the side on show, as they are typed
  get sideFields(): NonNullable<ViolinFamilyParams[Stage]> {
    return (this.sideMode === 'left' ? this.params.left![this.stage] : this.params[this.stage]) as NonNullable<ViolinFamilyParams[Stage]>;
  }

  // the params as a solver takes that side
  protected get sideParams(): ViolinFamilyParams {
    return this.sideMode === 'left' ? leftSide(this.params) : this.params;
  }

  // whether the fields on show set this side: its parts take the panel's inks, the other side's go grey
  protected isEditing(side: Side): boolean {
    return this.sideMode === 'mirror' || this.sideMode === side;
  }

  // turning from one side to the other is only a view; splitting or mirroring is an edit, and is
  // for every sided stage at once
  pickSide(mode: SideMode): void {
    if (mode !== 'mirror') {
      this.pickedSide = mode;
      writeWorkingState(SIDE_KEY, mode);
    }
    let mirror = mode === 'mirror';
    if (mirror === isMirrored(this.params)) return this.drawCanvas();
    setMirrored(this.params, mirror);
    this.recordEditAndRedraw();
  }
}
