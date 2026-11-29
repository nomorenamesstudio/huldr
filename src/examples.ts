// Example photos in public/examples/ (sources and licences in LICENSES.md).
// The start screen shows them as thumbnails, each credited to its photographer.
export type Example = { file: string; label: string; by: string; url: string };
export const EXAMPLES: Example[] = [
  { file: 'woman-curls.jpg', label: 'Woman with curly hair, colour', by: 'Good Faces', url: 'https://unsplash.com/photos/xmSWVeGEnJw' },
  { file: 'woman-mono.jpg', label: 'Woman with short hair, black and white', by: 'Rachel McDermott', url: 'https://unsplash.com/photos/0fN7Fxv1eWA' },
  { file: 'couple.jpg', label: 'Couple, two faces', by: 'Blake Carpenter', url: 'https://unsplash.com/photos/9ooMr_r7BlY' },
];
