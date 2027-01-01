import { afterNextRender, Directive, ElementRef, inject, OnDestroy } from '@angular/core';

// Put on a sidebar's container: every .ui-group title inside folds its group, whatever component
// drew it, so a panel needs nothing of its own. The .collapsed styling is in sidebar.css.
@Directive({
  selector: '[appCollapsibleGroups]',
  host: { '(click)': 'toggle($event)', '(keydown)': 'key($event)' },
})
export class CollapsibleGroupsDirective implements OnDestroy {
  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private observer: MutationObserver | null = null;

  constructor() {
    // panels come and go inside the container, so titles are made focusable as they appear
    afterNextRender(() => {
      this.observer = new MutationObserver(() => this.decorate());
      this.observer.observe(this.host, { childList: true, subtree: true });
      this.decorate();
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }

  toggle(e: Event): void {
    let target = e.target as HTMLElement;
    let title = target.closest('.ui-group-title');
    // a title's own buttons keep their click to themselves
    if (!title || target.closest('button, input, select, a, label')) return;
    let collapsed = title.parentElement!.classList.toggle('collapsed');
    title.setAttribute('aria-expanded', String(!collapsed));
  }

  key(e: KeyboardEvent): void {
    let target = e.target as HTMLElement;
    if (!target.classList.contains('ui-group-title') || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    this.toggle(e);
  }

  private decorate(): void {
    for (let title of this.host.querySelectorAll('.ui-group-title:not([tabindex])')) {
      title.setAttribute('tabindex', '0');
      title.setAttribute('role', 'button');
      title.setAttribute('aria-expanded', 'true');
    }
  }
}
