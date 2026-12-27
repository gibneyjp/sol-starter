// Decorative inline SVG for the Sticker Book look. Colours here
// are literal on purpose (inline SVG art is the one exception to the token rule in styles.js).

// The mascot: a smiling sun by day, a sleepy crescent moon with three sparkles at night.
//   solMascot(dark, size)  dark: boolean (pass this.hasAttribute("dark"))
//                          size: "large" (64 px, Today's header) or "small" (32 px, next to a
//                          title; thicker strokes so it still reads)
// Returns an SVG string wrapped in <span class="mascot" aria-hidden="true">.
export function solMascot(dark = false, size = "large") {
  const small = size === "small";
  const px = small ? 32 : 64;
  const open = (stroke) =>
    `<span class="mascot" aria-hidden="true"><svg width="${px}" height="${px}" viewBox="0 0 64 64" fill="none" stroke="${stroke}" stroke-linecap="round" stroke-linejoin="round" focusable="false">`;
  const close = "</svg></span>";
  if (dark && small) {
    return `${open("#fff1c9")}<path d="M52 1Q52 8 59 8Q52 8 52 15Q52 8 45 8Q52 8 52 1Z" fill="#ffc93c" stroke="none"/><path d="M60 19Q60 23 64 23Q60 23 60 27Q60 23 56 23Q60 23 60 19Z" fill="#ffc93c" stroke="none"/><path d="M35.26 10.24A22 22 0 1 0 53.55 27.57A15 15 0 0 1 35.26 10.24Z" fill="#ffe9a3" stroke-width="5"/><circle cx="25.5" cy="29" r="3" fill="#1f1a14" stroke="none"/><circle cx="38.5" cy="29" r="3" fill="#1f1a14" stroke="none"/><path d="M25.5 36q6.5 5.5 13 0" stroke="#1f1a14" stroke-width="4.5"/>${close}`;
  }
  if (dark) {
    return `${open("#fff1c9")}<path d="M51 4Q51 9 56 9Q51 9 51 14Q51 9 46 9Q51 9 51 4Z" fill="#ffc93c" stroke="none"/><path d="M59.5 17.8Q59.5 21 62.7 21Q59.5 21 59.5 24.2Q59.5 21 56.3 21Q59.5 21 59.5 17.8Z" fill="#ffc93c" stroke="none"/><path d="M42 1.9Q42 4.5 44.6 4.5Q42 4.5 42 7.1Q42 4.5 39.4 4.5Q42 4.5 42 1.9Z" fill="#ffc93c" stroke="none"/><path d="M35.26 10.24A22 22 0 1 0 53.55 27.57A15 15 0 0 1 35.26 10.24Z" fill="#ffe9a3" stroke-width="2.5"/><circle cx="21.5" cy="35.5" r="2.6" fill="#ffb3d1" stroke="none"/><circle cx="42.5" cy="35.5" r="2.6" fill="#ffb3d1" stroke="none"/><circle cx="26" cy="29" r="2.2" fill="#1f1a14" stroke="none"/><circle cx="38" cy="29" r="2.2" fill="#1f1a14" stroke="none"/><path d="M26 35.5q6 5.5 12 0" stroke="#1f1a14" stroke-width="2.5"/>${close}`;
  }
  if (small) {
    return `${open("#1f1a14")}<path d="M55 32h5M4 32h5M32 55v5M32 4v5M48.3 48.3l3.5 3.5M15.7 48.3l-3.5 3.5M48.3 15.7l3.5-3.5M15.7 15.7l-3.5-3.5" stroke-width="5"/><circle cx="32" cy="32" r="16" fill="#ffc93c" stroke-width="5"/><circle cx="25.5" cy="29" r="3" fill="#1f1a14" stroke="none"/><circle cx="38.5" cy="29" r="3" fill="#1f1a14" stroke="none"/><path d="M25.5 36q6.5 5.5 13 0" stroke-width="4.5"/>${close}`;
  }
  return `${open("#1f1a14")}<path d="M54 32h6M4 32h6M32 54v6M32 4v6M47.6 47.6l4.2 4.2M16.4 47.6l-4.2 4.2M47.6 16.4l4.2-4.2M16.4 16.4l-4.2-4.2" stroke-width="3"/><circle cx="32" cy="32" r="17" fill="#ffc93c" stroke-width="2.5"/><circle cx="21.5" cy="35.5" r="2.6" fill="#ffb3d1" stroke="none"/><circle cx="42.5" cy="35.5" r="2.6" fill="#ffb3d1" stroke="none"/><circle cx="26" cy="29" r="2.2" fill="#1f1a14" stroke="none"/><circle cx="38" cy="29" r="2.2" fill="#1f1a14" stroke="none"/><path d="M26 35.5q6 5.5 12 0" stroke-width="2.5"/>${close}`;
}
