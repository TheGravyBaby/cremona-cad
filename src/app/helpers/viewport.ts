/* One definition of "too small to hold a docked bar", shared by the tool bar and the recipe panel
   so the two can't drift apart on what counts as small. */

// a phone in landscape: if either dimension is short, neither bar should open
const WIDTH_PX = 900;
const HEIGHT_PX = 500;

/** Whether both docked bars should start collapsed, so a small screen opens on the drawing rather
 * than on two bars over it. A phone fails this in both orientations; a desktop clears it. */
export function isSmallViewport(): boolean {
  return window.innerWidth < WIDTH_PX || window.innerHeight < HEIGHT_PX;
}

// sets --app-viewport-height from the visual viewport: Chrome for iOS's toolbar isn't taken out of
// 100dvh. returns a teardown
export function trackViewportHeight(): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};

  const apply = () => {
    // pinch-zoom and the keyboard shrink the visual viewport; following would redraw and shift layout
    if (vv.scale > 1.01) return;
    const focused = document.activeElement?.tagName;
    if (focused === 'INPUT' || focused === 'TEXTAREA' || focused === 'SELECT') return;
    document.documentElement.style.setProperty('--app-viewport-height', `${Math.round(vv.height)}px`);
  };

  // a rotation settles a frame or two after the event fires, so measure late rather than at the turn
  const onRotate = () => setTimeout(apply, 300);

  apply();
  vv.addEventListener('resize', apply);
  window.addEventListener('orientationchange', onRotate);

  return () => {
    vv.removeEventListener('resize', apply);
    window.removeEventListener('orientationchange', onRotate);
  };
}
