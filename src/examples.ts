// Public-domain example photos in public/examples/ (sources in LICENSES.md).
// The start screen shows the first three as thumbnails; all of them can be loaded.
export type Example = { file: string; label: string };
export const EXAMPLES: Example[] = [
  { file: 'portrait-colour.jpg', label: 'Guide at Little Norway, Kodachrome, 1942' },
  { file: 'portrait-mono.jpg', label: 'Jack London, black and white' },
  { file: 'group.jpg', label: 'Three women, 1912' },
  { file: 'profile-left.jpg', label: 'Side profile portrait' },
];
