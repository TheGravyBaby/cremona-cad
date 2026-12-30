// what the 3D export specs mesh: the default violin with every stage seeded and both plates graduated
import { it } from 'vitest';
import { BassBarPanel } from '../bassbar-panel/bassbar-panel';
import { GraduationPanel, gridPoints } from '../graduation-panel/graduation-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { FHolePlacementPanel } from '../fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../fhole-contours-panel/fhole-contours-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { NeckPanel } from '../neck-panel/neck-panel';
import { VolutePanel } from '../volute-panel/volute-panel';
import { StringSetupPanel } from '../string-setup-panel/string-setup-panel';
import { ViolinFamilyParams, Wood, WoodPart } from '../../violin-family-types';
import { buildOwnWood, seedWood } from '../material-properties-panel/material-properties-panel';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';

export const blank = (): ViolinFamilyParams => JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));

export const seeded = (): ViolinFamilyParams => {
  const p = blank();
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  FlutingPanel.seed(p);
  FHolePlacementPanel.seed(p);
  FHoleContoursPanel.seed(p);
  LongArchingPanel.seed(p);
  GraduationPanel.seed(p);
  for (const plate of ['top', 'back'] as const) p.graduation![plate].points = gridPoints(p, 30, plate).map(pt => ({ ...pt, thickness: 3 }));
  BassBarPanel.seed(p);
  NeckPanel.seed(p);
  VolutePanel.seed(p);
  StringSetupPanel.seed(p);
  seedWood(p);
  return p;
};

// the part cut from a wood of the maker's own, copied from what it had, to edit
export const ownWood = (p: ViolinFamilyParams, part: WoodPart): Wood => {
  const was = p.wood![part];
  const w = buildOwnWood(p, typeof was === 'number' ? p.wood!.own.find(o => o.id === was)! : was);
  p.wood![part] = w.id;
  return w;
};
