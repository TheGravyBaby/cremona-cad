import { clipboardUnavailable, copiedToClipboard } from '../docs/messages';

// the `/` toolbar button: nothing computes with its output, it gets what's on screen into a bug report

// by hostname, not build flag: a production build checked locally gets the button, a hosted dev
// build doesn't
export function isLocalHost(): boolean {
  if (typeof location === 'undefined') return false;
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.local');
}

// both: the clipboard for pasting, the console for reading in place
export function copyToClipboard(label: string, text: string): void {
  console.log(`[${label}]`, text);
  navigator.clipboard?.writeText(text).then(
    () => copiedToClipboard(label, text.length),
    () => clipboardUnavailable(label),
  );
}
