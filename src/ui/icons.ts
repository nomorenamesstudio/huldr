// Inline SVG icons (stroke = currentColor), 24×24 grid.
const svg = (body: string, sw = 1.8): string =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICON = {
  box: svg('<rect x="4" y="6" width="16" height="12" rx="1.5" stroke-dasharray="3 2.2"/>'),
  paint: svg('<path d="M14.5 4.5l5 5L10 19H5v-5z"/>'),
  erase: svg('<path d="M7 20h12M5.5 15.5l9-9 4 4-9 9H8z"/>'),
  eyes: svg('<circle cx="7.5" cy="12" r="3.5"/><circle cx="16.5" cy="12" r="3.5"/><path d="M11 12h2"/>'),
  look: svg('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>'),
  save: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', 2),
  dice: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/><circle cx="15" cy="9" r="1.1" fill="currentColor"/><circle cx="9" cy="15" r="1.1" fill="currentColor"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 2),
  minus: svg('<path d="M5 12h14"/>', 2),
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  photo: svg('<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 15.5l-4.5-4.5-8 8"/>'),
  // Look: technique and analog effects
  glitch: svg('<path d="M4 4.5h11v4H4zM8 10h12v4H8zM3 15.5h12v4H3z"/>'),
  analog: svg('<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M7 5v14M17 5v14M3.5 9H7M3.5 15H7M17 9h3.5M17 15h3.5"/>'),
  flame: svg('<path d="M12 3c1.2 2.8 3 4.4 3 7.3a4.8 4.8 0 1 1-9.6 0c0-1.6.6-2.9 1.6-4.2C8 8.5 8.5 10 9.5 10.5c-.3-3 .9-5.5 2.5-7.5Z"/><path d="M12 13.2c.8.8 1.2 1.4 1.2 2.2a1.2 1.2 0 0 1-2.4 0c0-.8.5-1.4 1.2-2.2Z"/>'),
  tear: svg('<path d="M5 3h14v7.5l-2.5 1.5-2.5-1.5-2.5 1.5-2.5-1.5-2 1.5-2-1.5z"/><path d="M5 15l2 1.5 2-1.5 2.5 1.5 2.5-1.5 2.5 1.5 2.5-1.5V21H5z"/>'),
  scratch: svg('<path d="M4 15L15 4M6 20L20 6M11 20l8-8"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 2),
  undo: svg('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
  redo: svg('<path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>'),
};
