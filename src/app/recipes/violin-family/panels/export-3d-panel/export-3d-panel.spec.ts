// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Export3dPanel } from './export-3d-panel';
import { DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, ViolinFamilyParams } from '../../violin-family-types';
import { seeded } from './export-3d-spec-seeds';

const opened = (p: ViolinFamilyParams): Export3dPanel => {
  const panel = new Export3dPanel();
  panel.params = p;
  panel.flags = { ...DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS };
  panel.drawCanvas();
  return panel;
};

describe('the panel', () => {
  it('offers the body\'s meshes once it is graduated, and the neck\'s and the instrument\'s once the neck, scroll and strings are drafted', () => {
    const p = seeded();
    expect([...opened(p).meshesReady].sort()).toEqual(['back', 'garland', 'instrument', 'neck', 'top']);
    delete p.stringSetup;
    expect([...opened(p).meshesReady].sort()).toEqual(['back', 'garland', 'top']);
  });
});
