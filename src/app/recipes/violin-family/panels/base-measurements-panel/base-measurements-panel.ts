import { Component, Input } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Pt, Rectangle } from '../../../../models/types';
import { renderRect, renderSolveFailures } from '../../../../helpers/renderFuncs';
import { DraftError, readFailure, reportFailures, SolveFailure } from '../../../../helpers/validators';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { STROKE_WEIGHT } from '../../../../theme/palettes';
import { ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyRecipe, ViolinFamilyToggleKey } from '../../violin-family-types';
import { PanelComponentBase } from '../panel-component-base';
import { BodySolve } from '../../violin-family-solves';
import { ViolinFamilyRatios } from '../../violin-family-seed';
import { renderMainBouts, solveMainBouts } from '../main-bouts-panel/main-bouts-panel';
import { renderCorners, solveCorners } from '../corners-panel/corners-panel';
import { renderPlateContour, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import { needsValue, tooLarge, tooSmall } from '../../../../docs/messages';
import { IconDirective } from '../../../../icons/icon.directive';

// The body's envelope: the box the outline is drawn inside, and the rib line's box inset from it.
// Panel, then solve and ratios.

@Component({
  selector: 'app-vf-base-measurements-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './base-measurements-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class BaseMeasurementsPanel extends PanelComponentBase<never, ViolinFamilyRatios> {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = [];

  // the whole recipe too: the file's name, description and source are set here
  @Input({ required: true }) recipe!: ViolinFamilyRecipe;

  protected readonly pal = ThemeService.getPalette('classicCremona');

  // what the last draw solved; the template reads these rather than solving again
  body!: BodySolve;

  reportSolveFailures(): void {
    reportFailures(this.body.failures, 'Base Measurements');
  }

  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    this.body = solveBody(p);
    this.shownFailures = this.body.failures;
    this.ratios = calcBodyRatios(p);
    let m = solveMainBouts(p);
    let c = solveCorners(p);
    let pc = solvedPlateContour(p);
    let layers: RenderLayer[] = [];

    // a loaded instrument shows as built: the top plate's edge, purfling and f-holes. Otherwise
    // the instrument as far as it's been drafted, in grey under the envelope. Once there are
    // corners, the bouts end where the corners take over
    if (pc?.top) {
      layers.push(renderPlateContour(p, pc, this.pal, { showModuleArcs: false }, false, false));
      layers.push(renderFholes(p, this.pal));
    } else {
      if (m) {
        layers.push(renderMainBouts(p, c ? { ...m, U2: c.U2 ?? m.U2, L2: c.L2 ?? m.L2 } : m, this.pal, { showModuleArcs: false, showAllArcs: false, renderOuterPath: false }, false, null));
        layers.push(renderSolveFailures(m.failures, this.pal.alert, true));
      }
      if (c) {
        layers.push(renderCorners(p, c, this.pal, { showModuleArcs: false, showAllArcs: false, renderOuterPath: false }, false, null));
        layers.push(renderSolveFailures(c.failures, this.pal.alert, true));
      }
    }
    if (this.body.outer && this.body.ribBox) {
      layers.push(renderRect(this.body.outer, this.pal.neutral, 'none', STROKE_WEIGHT.guide));
      layers.push(renderRect(this.body.ribBox, this.pal.neutral, 'none', STROKE_WEIGHT.guide));
    }
    return layers;
  }
}

// a measurement that's missing or out of range is reported and the boxes aren't drawn; the field
// keeps what was typed
export function solveBody(p: ViolinFamilyParams): BodySolve {
  let b = p.body;
  let failures: SolveFailure[] = [];
  try { needMeasurement('height', 'body.height', b.height, 10, 3000); } catch (e) { failures.push(readFailure(e, 'Height')); }
  try { needMeasurement('width', 'body.width', b.width, 10, 3000); } catch (e) { failures.push(readFailure(e, 'Width')); }
  try { needMeasurement('rib thickness', 'body.rib', b.rib, 0.1, 5); } catch (e) { failures.push(readFailure(e, 'Rib thickness')); }
  try { needMeasurement('overhang', 'body.overhang', b.overhang, 1, 10); } catch (e) { failures.push(readFailure(e, 'Overhang')); }

  let inset = b.overhang + b.rib;
  if (failures.length) return { inset, outer: null, ribBox: null, failures };

  let hw = b.width / 2;
  let outer = new Rectangle(new Pt(-hw, 0), new Pt(hw, b.height));
  let ribBox = new Rectangle(new Pt(-hw + inset, inset), new Pt(hw - inset, b.height - inset));
  return { inset, outer, ribBox, failures };
}

export function calcBodyRatios(p: ViolinFamilyParams): Partial<ViolinFamilyRatios> {
  return { HtoW: p.body.height / p.body.width };
}

function needMeasurement(label: string, field: string, value: number, min: number, max: number): void {
  if (!Number.isFinite(value)) throw new DraftError(needsValue('Body', label), field);
  if (value < min) throw new DraftError(tooSmall('Body', label, min), field);
  if (value > max) throw new DraftError(tooLarge('Body', label, max), field);
}
