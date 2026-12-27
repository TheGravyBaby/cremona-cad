import { Component, inject, model } from '@angular/core';
import { TOOLTIPS } from '../docs/tooltips';
import { IconName } from '../icons/icons';
import { IconDirective } from '../icons/icon.directive';
import { SettingsService } from '../settings/settings.service';

// which side a panel's fields write to: both, the left mirrored from the right, or one side alone.
// Stands at the top of the panel, over every group, and draws nothing unless the asymmetry setting is
// on or the panel is already split

export type SideMode = 'mirror' | 'left' | 'right';

@Component({
  selector: 'app-side-picker',
  imports: [IconDirective],
  templateUrl: './side-picker.html',
  styleUrls: ['./side-picker.css'],
})
export class SidePicker {
  readonly side = model.required<SideMode>();
  protected readonly settings = inject(SettingsService);

  protected readonly modes: { id: SideMode; label: string; icon: IconName; hint: string }[] = [
    { id: 'left', label: 'Left', icon: 'body-left', hint: TOOLTIPS['sides.left'] },
    { id: 'mirror', label: 'Mirror', icon: 'body-both', hint: TOOLTIPS['sides.mirror'] },
    { id: 'right', label: 'Right', icon: 'body-right', hint: TOOLTIPS['sides.right'] },
  ];
}
