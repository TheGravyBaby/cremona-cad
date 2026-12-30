// what the dev export specs cut: the default violin drafted as far as the exports need, and a bit for each
import { ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { CornersPanel } from '../corners-panel/corners-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { FHolePlacementPanel } from '../fhole-placement-panel/fhole-placement-panel';
import { FHoleContoursPanel } from '../fhole-contours-panel/fhole-contours-panel';
import { FlutingPanel } from '../fluting-panel/fluting-panel';
import { LongArchingPanel } from '../long-arching-panel/long-arching-panel';
import { MouldPanel } from '../mould-panel/mould-panel';
import { NeckPanel } from '../neck-panel/neck-panel';
import { VolutePanel } from '../volute-panel/volute-panel';
import { StringSetupPanel } from '../string-setup-panel/string-setup-panel';
import { Bit, DEFAULT_SETTINGS, ExportId, TOOLS } from './dev-export-shop';

export const seeded = (): ViolinFamilyParams => {
  const p: ViolinFamilyParams = JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));
  MainBoutsPanel.seed(p);
  CornersPanel.seed(p);
  PlateContourPanel.seed(p);
  FHolePlacementPanel.seed(p);
  FHoleContoursPanel.seed(p);
  FlutingPanel.seed(p);
  LongArchingPanel.seed(p);
  NeckPanel.seed(p);
  VolutePanel.seed(p);
  MouldPanel.seed(p);
  StringSetupPanel.seed(p);
  return p;
};

export const flat: Bit = { diameter: TOOLS[0].diameter, shape: 'flat', feeds: TOOLS[0].feeds.soft };
export const purflingBit = (): Bit => {
  const t = TOOLS.find(t => t.diameter === 1.2)!;
  return { diameter: t.diameter, shape: t.shape, feeds: t.feeds.soft };
};
export const asBit = (t: { diameter: number; shape: Bit['shape']; angle?: number; feeds: { soft: Bit['feeds'] } }): Bit => ({ diameter: t.diameter, shape: t.shape, angle: t.angle, feeds: t.feeds.soft });
export const eyeBit = (): Bit => asBit(TOOLS.find(t => t.number === DEFAULT_SETTINGS.tools.eyes)!);
export const bitFor = (id: ExportId, p: ViolinFamilyParams): Bit => id === 'mould' ? { diameter: p.mould!.bitDiameter, shape: 'flat', feeds: null } : id === 'purfling' ? purflingBit() : id === 'fholes' ? eyeBit() : flat;
