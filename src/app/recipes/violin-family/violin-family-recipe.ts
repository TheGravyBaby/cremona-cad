import { ChangeDetectorRef, Component, ViewChild, effect, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RecipeComponentBase } from '../../recipe-base/recipe-base';
import { PanelComponentBase } from './panels/panel-component-base';
import { RecipeToolbarComponent } from '../../recipe-toolbar/recipe-toolbar';
import { ThemeService } from '../../theme/theme.service';
import { PANEL_KEY, RECIPE_KEY, readWorkingState, writeWorkingState } from '../../helpers/workingStorage';
import { isLocalHost } from '../../helpers/debugDump';
import { normalizeViolinFamilyRecipe } from './normalizer/violin-family-normalizer';
import {
  blankViolinFamilyRecipe, DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, VIOLIN_FAMILY_PANEL_IDS,
  VIOLIN_FAMILY_VIEW_FLAGS_KEY, ViolinFamilyPanelId, ViolinFamilyParams, ViolinFamilyRecipe,
  ViolinFamilyTemplate, ViolinFamilyToggleKey, ViolinFamilyViewFlags,
} from './violin-family-types';
import { BaseMeasurementsPanel, calcBodyRatios } from './panels/base-measurements-panel/base-measurements-panel';
import { MainBoutsPanel, solveMainBouts, calcMainBoutsRatios } from './panels/main-bouts-panel/main-bouts-panel';
import { CornersPanel, calcCornersRatios, solveCorners } from './panels/corners-panel/corners-panel';
import { PlateContourPanel, calcPlateContourRatios } from './panels/plate-contour-panel/plate-contour-panel';
import { FlutingPanel } from './panels/fluting-panel/fluting-panel';
import { FHolePlacementPanel, calcFholePlacementRatios } from './panels/fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel, calcFholeContoursRatios } from './panels/fhole-contours-panel/fhole-contours-panel';
import { LongArchingPanel } from './panels/long-arching-panel/long-arching-panel';
import { CrossArchingPanel } from './panels/cross-arching-panel/cross-arching-panel';
import { NeckPanel } from './panels/neck-panel/neck-panel';
import { VolutePanel } from './panels/volute-panel/volute-panel';
import { PegboxPanel } from './panels/pegbox-panel/pegbox-panel';
import { ScrollWidthsPanel } from './panels/scroll-widths-panel/scroll-widths-panel';
import { StringSetupPanel } from './panels/string-setup-panel/string-setup-panel';
import { MouldPanel } from './panels/mould-panel/mould-panel';
import { ExportPanel } from './panels/export-panel/export-panel';
import { DevFingerboardPanel } from './panels/dev-fingerboard-panel/dev-fingerboard-panel';
import { GraduationPanel } from './panels/graduation-panel/graduation-panel';
import { BassBarPanel } from './panels/bassbar-panel/bassbar-panel';
import { MaterialPropertiesPanel } from './panels/material-properties-panel/material-properties-panel';
import { DevExportPanel } from './panels/dev-export-panel/dev-export-panel';
import { CORPUS_TEMPLATES, isLocSourced, thumbnailHref } from './templates/corpus';
import { IconDirective } from '../../icons/icon.directive';
import { IconName } from '../../icons/icons';
import { CollapsibleGroupsDirective } from '../../shared/collapsible-groups';

// The Violin Family recipe: the Ceruti model rebuilt on a split between what the user sets
// (`d.params`, the file) and what each panel's solver derives from it (never written out). The
// shell owns panel order, the file, undo and the view toggles; every panel solves and draws itself.
//
// An edit takes two paths from here. A field writes its param through ngModel and calls its
// panel's recordEditAndRedraw(), which redraws at once and lands in onPanelEdit: commit() follows once the
// typing stops.

@Component({
  selector: 'app-violin-family',
  imports: [FormsModule, RecipeToolbarComponent, BaseMeasurementsPanel, MainBoutsPanel, CornersPanel, PlateContourPanel, FlutingPanel, FHolePlacementPanel, FHoleContoursPanel, LongArchingPanel, CrossArchingPanel, NeckPanel, VolutePanel, PegboxPanel, ScrollWidthsPanel, StringSetupPanel, MouldPanel, ExportPanel, DevFingerboardPanel, GraduationPanel, BassBarPanel, MaterialPropertiesPanel, DevExportPanel, IconDirective, CollapsibleGroupsDirective],
  templateUrl: './violin-family.html',
  styleUrls: ['../../sidebar.css', './violin-family.css'],
})
export class ViolinFamily extends RecipeComponentBase<ViolinFamilyRecipe> {

  protected readonly panelOrder: readonly PanelEntry[] = [
    { id: 'base', label: 'Base Measurements', toggles: BaseMeasurementsPanel.renderToggles },
    { id: 'mainBouts', label: 'Main Bouts', toggles: MainBoutsPanel.renderToggles, seed: MainBoutsPanel.seed },
    // the center bout is drafted here too: its arcs leave the same tips
    { id: 'corners', label: 'Corners & Center Bout', toggles: CornersPanel.renderToggles, seed: CornersPanel.seed },
    { id: 'mould', label: 'Mould', toggles: MouldPanel.renderToggles, seed: MouldPanel.seed },

    { id: 'plateContour', label: 'Plate Contour', toggles: PlateContourPanel.renderToggles, seed: PlateContourPanel.seed },
    { id: 'fluting', label: 'Fluting Channel', toggles: FlutingPanel.renderToggles, seed: FlutingPanel.seed },
    { id: 'longArching', label: 'Long Arching', toggles: LongArchingPanel.renderToggles, seed: LongArchingPanel.seed },
    // no seed: its shape is seeded with the long arch
    { id: 'crossArching', label: 'Cross Arching', toggles: CrossArchingPanel.renderToggles },
    
    { id: 'fHolePlacement', label: 'F-Hole Placement', toggles: FHolePlacementPanel.renderToggles, seed: FHolePlacementPanel.seed },
    { id: 'fHoleContours', label: 'F-Hole Contours', toggles: FHoleContoursPanel.renderToggles, seed: FHoleContoursPanel.seed },

    { id: 'neck', label: 'Neck', toggles: NeckPanel.renderToggles, seed: NeckPanel.seed },
    { id: 'volute', label: 'Volute', toggles: VolutePanel.renderToggles, seed: VolutePanel.seed },
    // no seed: the scroll is seeded whole with the volute
    { id: 'pegbox', label: 'Pegbox', toggles: PegboxPanel.renderToggles },
    { id: 'scrollWidths', label: 'Scroll Widths', toggles: ScrollWidthsPanel.renderToggles },
    
    { id: 'stringSetup', label: 'String Setup', toggles: StringSetupPanel.renderToggles, seed: StringSetupPanel.seed },
    // features on trial, never offered off localhost
    ...(isLocalHost() ? [{ id: 'graduation', label: 'Graduation', toggles: GraduationPanel.renderToggles, seed: GraduationPanel.seed } as const] : []),
    ...(isLocalHost() ? [{ id: 'bassBar', label: 'Bass Bar', toggles: BassBarPanel.renderToggles, seed: BassBarPanel.seed } as const] : []),
    ...(isLocalHost() ? [{ id: 'materials', label: 'Material Properties', toggles: MaterialPropertiesPanel.renderToggles, seed: MaterialPropertiesPanel.seed } as const] : []),
    { id: 'export', label: 'Export', toggles: ExportPanel.renderToggles },
    ...(isLocalHost() ? [{ id: 'devFingerboard', label: 'Dev Fingerboard', toggles: DevFingerboardPanel.renderToggles, seed: StringSetupPanel.seed } as const] : []),
    // drives the maker's own CNC, so it is never offered off localhost; its component is only named
    // inside @defer, so its planner is a separate chunk that is fetched only when the tab opens
    ...(isLocalHost() ? [{ id: 'devExport', label: 'Dev Export', toggles: [] } as const] : []),

  ];

  private readonly themeService = inject(ThemeService);

  // a field initializer, not a lifecycle hook: the base class restores a session in ngOnInit by
  // matching the stored recipeName against this one, so it has to be set before then
  override d: ViolinFamilyRecipe = blankViolinFamilyRecipe();
  override openPanel: ViolinFamilyPanelId = 'base';

  viewFlags: ViolinFamilyViewFlags = { ...DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, ...readStoredViewFlags() };

  // only one panel is ever mounted, behind mutually exclusive @if blocks in the template
  @ViewChild('panelRef') private panelRef?: PanelComponentBase;

  constructor(private readonly cdr: ChangeDetectorRef) {
    super();
    effect(() => {
      this.themeService.mode();
      this.panelRef?.drawCanvas();
    });
    this.initializePanelFlow(this.panelOrder);
    this.initializeDebounce(() => this.refreshBoundInputs());
  }

  // the open panel's toggles in the bar's own groups and order, whatever order the panel lists them in
  get viewToggleGroups(): ViewToggle[][] {
    let shown = this.panelOrder.find(panel => panel.id === this.openPanel)?.toggles ?? [];
    return VIEW_TOGGLE_GROUPS
      .map(group => group.filter(toggle => shown.includes(toggle.key) && this.hasSomethingToShow(toggle.key)))
      .map(group => group.map(toggle => toggle.all && shown.includes(toggle.all.key) ? toggle : { ...toggle, all: undefined }))
      .filter(group => group.length > 0);
  }

  // a toggle that would draw nothing on this instrument is left off the bar
  private hasSomethingToShow(key: ViolinFamilyToggleKey): boolean {
    let { graduation, fluting, arching } = this.d.params;
    if (key === 'showPlateInside') return !!graduation && (graduation.top.points.length > 0 || graduation.back.points.length > 0);
    if (key === 'showFlutingEdge') return !!fluting;
    // a crown has no arcs, but a cycloid is rolled out by a circle
    if (key === 'showModuleArcs' && this.openPanel === 'crossArching') return arching?.top.cross.type === 'cycloid' || arching?.back.cross.type === 'cycloid';
    return true;
  }

  private _lastLoadedParamsSnapshot = '';

  // the gallery is the base panel's first section while it's open: on a first visit, with no session
  // to restore, and when asked for from the file menu. Picking a card, the blank or hiding it puts it away
  galleryOpen = false;

  // off localhost, a template with an image from a host other than the Library of Congress is left
  // out; see isLocSourced
  get templateCards(): { key: string; instrument: string; meta: string; thumb?: string }[] {
    return CORPUS_TEMPLATES
      .filter(t => isLocalHost() || isLocSourced(t))
      .map(t => ({ key: t.key, instrument: t.fileName, meta: t.description ?? '', thumb: thumbnailHref(t) }));
  }

  openTemplateGallery(): void {
    this.galleryOpen = true;
    this.setOpenPanel('base');
  }

  // asks only when there is work to lose, as starting a new instrument does
  loadTemplate(key: string): void {
    let template = CORPUS_TEMPLATES.find(t => t.key === key);
    if (!template || !this.confirmDiscard('Load template? Any unsaved changes will be lost.')) return;
    this.loadFile(JSON.parse(JSON.stringify(template)) as ViolinFamilyTemplate);
    this.galleryOpen = false;
  }

  private confirmDiscard(message: string): boolean {
    let dirty = !!this._lastLoadedParamsSnapshot && JSON.stringify(this.d.params) !== this._lastLoadedParamsSnapshot;
    return !dirty || confirm(message);
  }

  // the session's panel is put back before the first draw, so the right panel is the one that mounts
  override ngOnInit(): void {
    let freshVisit = !this.readStoredRecipe();
    super.ngOnInit();
    this.galleryOpen = freshVisit;
    this.panelFlow?.refreshEnabledPanels();
    let saved = readWorkingState(PANEL_KEY) ?? '';
    let known = (VIOLIN_FAMILY_PANEL_IDS as readonly string[]).includes(saved);
    this.setOpenPanel(known && this.isPanelEnabled(saved) ? saved : this.openPanel);
    this._lastLoadedParamsSnapshot = JSON.stringify(this.d.params);
  }

  // the canvas calls this after mount and after every load: a new drawing, so it's framed. The
  // open panel does the drawing, once the template has caught up with a replaced `d`
  override firstRender = (): void => {
    this.requestFit.emit();
    setTimeout(() => this.panelRef?.drawCanvas());
  };

  // every way a panel opens comes through here: a pick, the session, a load, an undo. Its stage is
  // seeded before it mounts, so a panel never sees its own params missing; edits seed again below
  protected override setOpenPanel(panel: string): void {
    // dev export draws in the machine's coordinates, the mould shifted onto the sheet, so crossing
    // in or out moves the whole drawing; framed again once the new panel has drawn
    if ((panel === 'devExport') !== (this.openPanel === 'devExport')) setTimeout(() => this.requestFit.emit());
    super.setOpenPanel(panel);
    this.panelOrder.find(entry => entry.id === panel)?.seed?.(this.d.params);
    // the stage just seeded is what unlocks the next panel
    this.panelFlow?.refreshEnabledPanels();
  }

  override canOpenPanel(panel: string): boolean {
    let p = this.d.params;
    switch (panel) {
      case 'base': return true;
      case 'mainBouts': return p.body.width > 0 && p.body.height > 0;
      case 'corners': {
        let m = solveMainBouts(p);
        return !!p.corners || !!(m?.U0 && m.U1 && m.L0 && m.L1);
      }
      case 'plateContour': {
        let c = solveCorners(p);
        return !!p.plateContour || !!(c?.C0 && (p.corners!.cornerless || (c.C2 && c.C1)));
      }
      case 'mould':
      case 'export': return !!p.corners;
      case 'fluting':
      case 'fHolePlacement': return !!p.plateContour;
      case 'fHoleContours': return !!p.fHoles;
      case 'longArching': return !!p.fluting;
      case 'crossArching':
      case 'neck': return !!p.arching;
      case 'volute': return !!p.neck;
      case 'pegbox':
      case 'scrollWidths': return !!p.scroll;
      case 'stringSetup': return !!p.neck;
      case 'devFingerboard': return isLocalHost() && !!p.neck;
      case 'graduation': return isLocalHost() && !!p.arching;
      case 'bassBar': return isLocalHost() && !!p.graduation && !!p.fHoles;
      case 'materials': return isLocalHost() && !!p.arching;
      case 'devExport': return isLocalHost() && !!p.mould;
      default: return false;
    }
  }

  // undo just replaced `d` wholesale, and the panel's binding still points at the old object
  // until change detection runs, so the redraw waits a macrotask
  protected override onStateRestored(): void {
    setTimeout(() => {
      if (this._destroyed) return;
      this.panelRef?.drawCanvas();
    });
  }

  protected override refreshBoundInputs(): void {
    queueMicrotask(() => this.cdr.markForCheck());
  }

  onRenderToggle(key: ViolinFamilyToggleKey): void {
    this.viewFlags[key] = !this.viewFlags[key];
    // every stage's arcs take in this one's, so All never stands lit over a dark button
    if (key === 'showAllArcs' && this.viewFlags.showAllArcs) this.viewFlags.showModuleArcs = true;
    if (key === 'showModuleArcs' && !this.viewFlags.showModuleArcs) this.viewFlags.showAllArcs = false;
    if (key === 'showAllCircles' && this.viewFlags.showAllCircles) this.viewFlags.showModuleCircles = true;
    if (key === 'showModuleCircles' && !this.viewFlags.showModuleCircles) this.viewFlags.showAllCircles = false;
    writeWorkingState(VIOLIN_FAMILY_VIEW_FLAGS_KEY, JSON.stringify(this.viewFlags));
    this.panelRef?.drawCanvas();
  }

  // a panel's field was edited: its stage is seeded again (a toggle may have opened new fields),
  // and the commit waits for the typing to stop. The panel redraws itself straight after
  onPanelEdit(): void {
    this.panelOrder.find(entry => entry.id === this.openPanel)?.seed?.(this.d.params);
    this.debounce(() => this.commit());
  }

  // what an edit settles into: debounce() has pushed the undo entry by the time this runs
  private commit(): void {
    this.panelFlow?.refreshEnabledPanels();
    this.panelRef?.reportSolveFailures();
    this.stampRatios();
    writeWorkingState(RECIPE_KEY, JSON.stringify(this.d));
  }

  // the ratios ride on the file as a record for study; nothing reads them back, so they are
  // rewritten from the params before every write rather than trusted. One line per panel
  private stampRatios(): void {
    let p = this.d.params;
    this.d.ratios = {
      ...calcBodyRatios(p),
      ...calcMainBoutsRatios(p),
      ...calcCornersRatios(p),
      ...calcPlateContourRatios(p),
      ...calcFholePlacementRatios(p),
      ...calcFholeContoursRatios(p),
    };
  }

  protected override serializeRecipe(): string {
    this.stampRatios();
    return super.serializeRecipe();
  }

  protected override normalize(file: unknown): ViolinFamilyRecipe | null {
    return normalizeViolinFamilyRecipe(file);
  }

  override loadFile(raw: unknown): void {
    super.loadFile(raw);
    this._lastLoadedParamsSnapshot = JSON.stringify(this.d.params);
    this.panelFlow?.refreshEnabledPanels();
    this.setOpenPanel('base');
    writeWorkingState(PANEL_KEY, 'base');
  }

  onNewClick(): void {
    if (!this.confirmDiscard('Start a new instrument? Any work you have not saved will be lost.')) return;
    this.loadFile(blankViolinFamilyRecipe());
    this.galleryOpen = false;
  }

  // the toolbar's name field sits outside the panel, so it commits by hand
  onFileNameChange(name: string): void {
    this.d.fileName = name;
    this.debounce(() => this.commit());
  }
}

// one button on the view bar. `all` is the sliver on its right, for a panel that offers it
interface ViewToggle {
  key: ViolinFamilyToggleKey;
  icon: IconName;
  label: string;
  all?: { key: ViolinFamilyToggleKey; label: string; title: string };
}

// the bar's buttons, left to right with a divider between groups: how big it is, how it was drawn,
// what it was placed against, and what else is there
export const VIEW_TOGGLE_GROUPS: readonly ViewToggle[][] = [
  [
    { key: 'showMeasurements', icon: 'measurements', label: 'Show Measurements' },
  ],
  [
    {
      key: 'showModuleArcs', icon: 'module-arcs', label: 'Show Arcs',
      all: { key: 'showAllArcs', label: 'Show All Arcs', title: 'Show All Arcs (every outline stage, not just this one)' },
    },
    {
      key: 'showModuleCircles', icon: 'circles', label: 'Show Circles',
      all: { key: 'showAllCircles', label: 'Show All Circles', title: 'Show All Circles (every outline stage, not just this one)' },
    },
  ],
  [
    { key: 'showBounds', icon: 'bounds', label: 'Show Bounds' },
    { key: 'showFholePlacementGuides', icon: 'placement-guides', label: 'Show Eye Placement' },
    { key: 'showBeardGuides', icon: 'beard-guides', label: 'Show Beard Guides' },
  ],
  [
    { key: 'renderOuterPath', icon: 'plate-edge', label: 'Show Plate Edge' },
    { key: 'showRibOutline', icon: 'rib-outline', label: 'Show Rib Line' },
    { key: 'showBlocks', icon: 'blocks', label: 'Show Blocks' },
    { key: 'showFlutingEdge', icon: 'fluting-edge', label: 'Show Fluting Edge' },
    { key: 'showPlateInside', icon: 'plate-inside', label: 'Show Graduated Inside' },
    { key: 'showFingerboard', icon: 'fingerboard', label: 'Show Fingerboard' },
    { key: 'showGraduationPoints', icon: 'graduation-points', label: 'Show Points' },
  ],
];

interface PanelEntry {
  id: ViolinFamilyPanelId;
  label: string;
  toggles: readonly ViolinFamilyToggleKey[];
  seed?: (p: ViolinFamilyParams) => void;
}

// spread over the defaults, so a flag added since the tab last wrote picks up its default
function readStoredViewFlags(): Partial<ViolinFamilyViewFlags> {
  try {
    return JSON.parse(readWorkingState(VIOLIN_FAMILY_VIEW_FLAGS_KEY) ?? '{}');
  } catch {
    return {};
  }
}
