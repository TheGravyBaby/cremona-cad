import { Component, inject, model } from '@angular/core';
import { TOOLTIPS } from '../docs/tooltips';
import { SettingsService } from '../settings/settings.service';

// which side a group's fields write to: both, the left mirrored from the right, or one side alone.
// Hangs at the right of a .ui-group-title, and draws nothing unless the asymmetry setting is on

export type SideMode = 'mirror' | 'left' | 'right';

@Component({
  selector: 'app-side-picker',
  templateUrl: './side-picker.html',
  styleUrls: ['./side-picker.css'],
})
export class SidePicker {
  readonly side = model.required<SideMode>();
  protected readonly settings = inject(SettingsService);

  protected readonly modes: { id: SideMode; label: string; hint: string }[] = [
    { id: 'mirror', label: 'Mirror', hint: TOOLTIPS['sides.mirror'] },
    { id: 'left', label: 'Left', hint: TOOLTIPS['sides.left'] },
    { id: 'right', label: 'Right', hint: TOOLTIPS['sides.right'] },
  ];
}
