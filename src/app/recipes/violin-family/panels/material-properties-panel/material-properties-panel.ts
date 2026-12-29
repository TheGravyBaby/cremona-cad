import { Component, ElementRef, OnDestroy, OnInit, signal, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { renderPlateContour, solvedPlateContour } from '../plate-contour-panel/plate-contour-panel';
import { renderFholes } from '../fhole-contours-panel/fhole-contours-panel';
import { renderGarland, solvedGraduation } from '../graduation-panel/graduation-panel';
import { renderNeckViews, solveNeck } from '../neck-panel/neck-panel';
import { renderBoardInPlan, solvedWoodVolumes } from '../export-3d-panel/export-3d-panel';
import { NumberStepperDirective } from '../../../../shared/number-stepper';
import { ThemeService } from '../../../../theme/theme.service';
import { RenderLayer, ViolinFamilyParams, ViolinFamilyToggleKey, Wood, WoodParams, WoodPart, WoodPreset } from '../../violin-family-types';
import { WoodConstants, WoodVolumes } from '../../violin-family-solves';
import { PanelComponentBase } from '../panel-component-base';
import { IconDirective } from '../../../../icons/icon.directive';

// The wood each part is cut from and what the part weighs in it, localhost only while graduation is:
// a table of the parts, each with its wood, and below it the woods on the instrument, a preset to
// read or one of the maker's own to edit. Presets, then the panel, then the woods' calculations.

export const WOOD_PARTS: readonly WoodPart[] = ['top', 'bassBar', 'back', 'ribs', 'linings', 'blocks', 'neck', 'fingerboard', 'soundPost'];

// spruce, maple and ebony are the app's own, Sitka spruce's and sugar maple's ratios on typical
// tonewood, ebony taking maple's. The rest are the USDA Wood Handbook's (FPL-GTR-190, ch. 5) averages
// at 12 % moisture, the stiffness along 1.1 × the bending figure: western red cedar, eastern
// cottonwood with yellow-poplar's across–through shear, black willow on cottonwood's ratios, black
// walnut, black cherry with maple's across–through shear ratio, Honduras mahogany with its density
// worked out from the green figure
export const WOOD_PRESETS: Record<WoodPreset, WoodConstants> = {
  spruce: { name: 'Spruce', density: 420, stiffness: [12, 0.936, 0.516], shear: [0.768, 0.732, 0.036], poisson: [0.372, 0.467, 0.435] },
  cedar: { name: 'Cedar', density: 360, stiffness: [8.5, 0.689, 0.468], shear: [0.74, 0.731, 0.0425], poisson: [0.378, 0.296, 0.484] },
  maple: { name: 'Maple', density: 620, stiffness: [11, 1.452, 0.715], shear: [1.221, 0.693, 0.22], poisson: [0.424, 0.476, 0.774] },
  poplar: { name: 'Poplar', density: 450, stiffness: [10.3, 0.855, 0.484], shear: [0.783, 0.536, 0.113], poisson: [0.344, 0.42, 0.875] },
  willow: { name: 'Willow', density: 440, stiffness: [7.7, 0.639, 0.362], shear: [0.585, 0.4, 0.0847], poisson: [0.344, 0.42, 0.875] },
  walnut: { name: 'Walnut', density: 620, stiffness: [12.8, 1.357, 0.717], shear: [1.088, 0.794, 0.269], poisson: [0.495, 0.632, 0.718] },
  cherry: { name: 'Cherry', density: 560, stiffness: [11.3, 2.226, 0.972], shear: [1.661, 1.096, 0.226], poisson: [0.392, 0.428, 0.695] },
  mahogany: { name: 'Mahogany', density: 540, stiffness: [11.3, 1.209, 0.723], shear: [0.746, 0.972, 0.316], poisson: [0.314, 0.533, 0.6] },
  ebony: { name: 'Ebony', density: 1150, stiffness: [17, 2.244, 1.105], shear: [1.887, 1.071, 0.34], poisson: [0.424, 0.476, 0.774] },
};

// what every part is cut from until the maker says otherwise, and what is read while nobody has
const DEFAULT_WOOD: WoodParams = {
  top: 'spruce', bassBar: 'spruce', back: 'maple', ribs: 'maple', linings: 'spruce', blocks: 'spruce', neck: 'maple', fingerboard: 'ebony', soundPost: 'spruce', own: [],
};

export const WOOD_PART_NAMES: Record<WoodPart, string> = {
  top: 'Top', bassBar: 'Bass Bar', back: 'Back', ribs: 'Ribs', linings: 'Linings', blocks: 'Blocks', neck: 'Neck', fingerboard: 'Fingerboard', soundPost: 'Sound Post',
};

@Component({
  selector: 'app-vf-material-properties-panel',
  imports: [FormsModule, IconDirective, NumberStepperDirective],
  templateUrl: './material-properties-panel.html',
  styleUrls: ['../../../../sidebar.css', '../../violin-family.css'],
})
export class MaterialPropertiesPanel extends PanelComponentBase implements OnInit, OnDestroy {
  static readonly renderToggles: readonly ViolinFamilyToggleKey[] = [];
  protected readonly pal = ThemeService.getPalette('lamplight');
  protected readonly parts = WOOD_PARTS;
  protected readonly partNames = WOOD_PART_NAMES;
  protected readonly presets = Object.keys(WOOD_PRESETS) as WoodPreset[];
  protected readonly presetConstants = WOOD_PRESETS;

  static seed(p: ViolinFamilyParams): void {
    seedWood(p);
  }

  // the wood shown under the list, which opens on the top's; and whether along and across are typed
  // as stiffness or as the speed of sound
  shown: WoodPreset | number = 'spruce';
  bySpeed = false;
  // the parts' volumes, read once the panel has drawn, since they take about half a second
  readonly volumes = signal<WoodVolumes | null>(null);
  private volumesTimer: ReturnType<typeof setTimeout> | undefined;
  @ViewChild('nameField') private nameField?: ElementRef<HTMLInputElement>;

  get wood(): WoodParams {
    return this.params.wood!;
  }

  // the maker's wood showing, or null for a preset
  get own(): Wood | null {
    let shown = this.shown;
    return typeof shown === 'number' ? this.wood.own.find(w => w.id === shown) ?? null : null;
  }

  get shownConstants(): WoodConstants {
    let own = this.own;
    return own ? calcOwnWood(own) : WOOD_PRESETS[this.shown as WoodPreset];
  }

  // the presets some part is cut from, and the one showing whether or not
  get presetsInUse(): WoodPreset[] {
    return this.presets.filter(k => k === this.shown || WOOD_PARTS.some(part => this.wood[part] === k));
  }

  override ngOnInit(): void {
    this.showTopWood();
    super.ngOnInit();
    this.volumesTimer = setTimeout(() => this.volumes.set(solvedWoodVolumes(this.params)));
  }

  private showTopWood(): void {
    let top = this.wood.top;
    this.shown = typeof top === 'string' || this.wood.own.some(w => w.id === top) ? top : 'spruce';
  }

  ngOnDestroy(): void {
    clearTimeout(this.volumesTimer);
  }

  reportSolveFailures(): void {}

  partConstants(part: WoodPart): WoodConstants {
    return calcWood(this.params, part);
  }

  grams(part: WoodPart): number | null {
    let volume = this.volumes()?.[part] ?? null;
    return volume === null ? null : volume * calcWood(this.params, part).density * 1e-6;
  }

  get totalGrams(): number | null {
    let weighed = WOOD_PARTS.map(part => this.grams(part)).filter(g => g !== null);
    return weighed.length ? weighed.reduce((sum, g) => sum + g!, 0) : null;
  }

  isShown(part: WoodPart): boolean {
    return this.wood[part] === this.shown;
  }

  // three figures, as the presets give theirs; the whole number from a hundred up
  format(v: number | null | undefined): string {
    if (v === null || v === undefined || !Number.isFinite(v)) return '';
    return String(v >= 100 ? Math.round(v * 10) / 10 : Number(v.toPrecision(3)));
  }

  choose(part: WoodPart, pick: WoodPreset | number): void {
    this.wood[part] = pick;
    this.shown = pick;
    this.recordEditAndRedraw();
  }

  show(pick: WoodPreset | number): void {
    this.shown = pick;
  }

  // Edit on a preset and Copy on the maker's own make a new wood and show it; no part takes it
  copyShown(): void {
    let own = this.own;
    let w = buildOwnWood(this.params, own ?? (this.shown as WoodPreset));
    this.shown = w.id;
    this.recordEditAndRedraw();
    setTimeout(() => {
      this.nameField?.nativeElement.focus();
      this.nameField?.nativeElement.select();
    });
  }

  // its parts go back to the preset it was copied from
  removeShown(): void {
    let own = this.own;
    if (!own) return;
    for (let part of WOOD_PARTS) if (this.wood[part] === own.id) this.wood[part] = own.preset;
    this.wood.own = this.wood.own.filter(w => w !== own);
    this.shown = own.preset;
    this.recordEditAndRedraw();
  }

  get isShownUnused(): boolean {
    return !WOOD_PARTS.some(part => this.wood[part] === this.shown);
  }

  // a name cleared or taken is set right once the field is left
  settleName(): void {
    let own = this.own;
    if (!own) return;
    let name = calcWoodName(this.params, own.name.trim() || `My ${WOOD_PRESETS[own.preset].name}`, own.id);
    if (name === own.name) return;
    own.name = name;
    this.recordEditAndRedraw();
  }

  // along and across as the switch shows them: a value typed the other way is worked out from it
  measured(i: number): number | null {
    let own = this.own!;
    if (this.bySpeed) {
      let typed = own.speed[i];
      if (typed !== null && typed !== undefined) return typed;
      let e = own.stiffness[i];
      return e !== null && e > 0 && own.density > 0 ? Math.round(Math.sqrt(e * 1e9 / own.density)) : null;
    }
    let typed = own.speed[i];
    if (typed === null || typed === undefined) return own.stiffness[i];
    let e = calcOwnWood(own).stiffness[i];
    return e > 0 ? Number(e.toPrecision(3)) : null;
  }

  setMeasured(i: number, v: number | null): void {
    let own = this.own!;
    if (this.bySpeed) {
      own.speed[i] = v;
      own.stiffness[i] = null;
    } else {
      own.stiffness[i] = v;
      own.speed[i] = null;
    }
    this.recordEditAndRedraw();
  }

  // the instrument as the neck panel shows it once there is a neck, the garland under the top; the
  // plates alone before that
  protected buildCanvasLayers(): RenderLayer[] {
    let p = this.params;
    // an undo can take away the wood showing
    if (typeof this.shown === 'number' && !this.own) this.showTopWood();
    let pc = solvedPlateContour(p)!;
    let g = p.graduation ? solvedGraduation(p) : null;
    let n = p.neck ? solveNeck(p) : null;
    let front = [...(g ? [renderGarland(g, this.pal)] : []), ...(p.stringSetup ? [renderBoardInPlan(p, this.pal)] : [])];
    if (n?.neckTop) return renderNeckViews(p, n, pc, this.pal, { ground: true, front });
    return [renderPlateContour(p, pc, this.pal, this.flags, false), renderFholes(p, this.pal), ...front];
  }
}

export function seedWood(p: ViolinFamilyParams): void {
  p.wood ??= { ...DEFAULT_WOOD, own: [] };
}

// a wood of the maker's own copied from a preset or another of theirs, added to the file and given
// to no part; named "My Maple" from a preset, after the wood it was copied from otherwise
export function buildOwnWood(p: ViolinFamilyParams, from: WoodPreset | Wood): Wood {
  seedWood(p);
  let own = p.wood!.own;
  let c = typeof from === 'string' ? WOOD_PRESETS[from] : calcOwnWood(from);
  let w: Wood = {
    id: own.reduce((top, o) => Math.max(top, o.id + 1), 0),
    name: '',
    preset: typeof from === 'string' ? from : from.preset,
    density: c.density,
    stiffness: [...(typeof from === 'string' ? c.stiffness : from.stiffness)],
    speed: typeof from === 'string' ? [null, null] : [...from.speed],
    shear: [...c.shear],
    poisson: [...c.poisson],
  };
  w.name = calcWoodName(p, typeof from === 'string' ? `My ${c.name}` : from.name, w.id);
  own.push(w);
  return w;
}

// `want`, or `want 2` and on, so no two woods on the instrument, presets among them, share a name
export function calcWoodName(p: ViolinFamilyParams, want: string, id: number): string {
  let taken = (name: string) => Object.values(WOOD_PRESETS).some(c => c.name === name) || !!p.wood?.own.some(w => w.id !== id && w.name === name);
  let name = want, n = 2;
  while (taken(name)) name = `${want} ${n++}`;
  return name;
}

// the part's wood, a preset's or the maker's own; a part never given one is cut from its default
export function calcWood(p: ViolinFamilyParams, part: WoodPart): WoodConstants {
  let pick = p.wood?.[part] ?? DEFAULT_WOOD[part];
  if (typeof pick === 'string') return WOOD_PRESETS[pick];
  let own = p.wood!.own.find(w => w.id === pick);
  return own ? calcOwnWood(own) : WOOD_PRESETS[DEFAULT_WOOD[part] as WoodPreset];
}

// a stiffness measured as a speed is the density times its square; a speed of 0 or less is no
// stiffness, so it is caught as one, and a cleared density is caught before either
export function calcOwnWood(w: Wood): WoodConstants {
  let stiffness = w.stiffness.map((e, i) => {
    let c = w.speed[i];
    if (c === null || c === undefined) return e;
    return c > 0 ? (w.density ?? 0) * c * c * 1e-9 : 0;
  });
  return { name: w.name, density: w.density, stiffness: stiffness as number[], shear: w.shear, poisson: w.poisson };
}
