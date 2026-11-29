// Example photos in public/examples/ (sources and licences in LICENSES.md).
// The start screen shows them as thumbnails.
export type Example = { file: string; label: string };
export const EXAMPLES: Example[] = [
  { file: 'woman-curls.jpg', label: 'Woman with curly hair, colour' },
  { file: 'woman-mono.jpg', label: 'Woman with short hair, black and white' },
  { file: 'couple.jpg', label: 'Couple, two faces' },
];
