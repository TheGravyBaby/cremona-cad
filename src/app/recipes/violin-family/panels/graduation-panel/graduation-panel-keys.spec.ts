import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ToolRegistryService } from '../../../../draft-canvas/tools/tool-registry';
import { Pt } from '../../../../models/types';
import { DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS, ViolinFamilyParams } from '../../violin-family-types';
import { DEFAULT_VIOLIN_FAMILY_PARAMS } from '../../violin-family-seed';
import { CornersPanel } from '../corners-panel/corners-panel';
import { MainBoutsPanel } from '../main-bouts-panel/main-bouts-panel';
import { PlateContourPanel } from '../plate-contour-panel/plate-contour-panel';
import { GraduationPanel } from './graduation-panel';

describe('the graduation map under the keys', () => {
  it('keeps focus on the picked chip as the moves re-deal the map', async () => {
    const p: ViolinFamilyParams = JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    PlateContourPanel.seed(p);
    GraduationPanel.seed(p);
    const fixture = TestBed.createComponent(GraduationPanel);
    fixture.componentRef.setInput('params', p);
    fixture.componentRef.setInput('flags', DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS);
    const root: HTMLElement = fixture.nativeElement;
    document.body.appendChild(root);
    await fixture.whenStable();

    root.querySelector<HTMLElement>('.graduation-chip[data-i="0"]')!.click();
    await fixture.whenStable();
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
      for (let n = 0; n < 8; n++) {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true, cancelable: true }));
        await fixture.whenStable();
        expect((document.activeElement as HTMLElement).dataset['i']).toBe('0');
      }
    }
    root.remove();
  });
});

describe('punching points', () => {
  it('stays armed from point to point until a click off the plate', async () => {
    const p: ViolinFamilyParams = JSON.parse(JSON.stringify(DEFAULT_VIOLIN_FAMILY_PARAMS));
    MainBoutsPanel.seed(p);
    CornersPanel.seed(p);
    PlateContourPanel.seed(p);
    GraduationPanel.seed(p);
    p.graduation!.top.points = [];
    const fixture = TestBed.createComponent(GraduationPanel);
    fixture.componentRef.setInput('params', p);
    fixture.componentRef.setInput('flags', DEFAULT_VIOLIN_FAMILY_VIEW_FLAGS);
    await fixture.whenStable();
    const panel = fixture.componentInstance;
    const tools = TestBed.inject(ToolRegistryService);
    const click = (x: number, y: number) => tools.activeTool?.onPointerDown(new Pt(x, y), null!);
    const ground = panel.solve.ground!;
    const mid = (Math.min(...ground.loop.map(q => q.y)) + Math.max(...ground.loop.map(q => q.y))) / 2;

    // a canvas that redraws under the press, as the real one does
    const canvas = document.body.appendChild(document.createElement('app-draft-canvas'));
    const press = (x: number, y: number) => {
      const target = canvas.appendChild(document.createElement('div'));
      target.addEventListener('pointerdown', () => { click(x, y); target.remove(); });
      target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    };

    panel.togglePunch('top');
    press(0, mid);
    press(20, mid);
    expect(panel.punching).toBe(true);
    expect(p.graduation!.top.points.length).toBe(2);
    click(10000, mid);
    expect(panel.punching).toBe(false);
    expect(p.graduation!.top.points.length).toBe(2);
    canvas.remove();
    fixture.destroy();
  });
});
