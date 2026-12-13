// Example photos in public/examples/ (sources and licences in LICENSES.md).
// The start screen shows three of them, picked at random, each credited to its photographer.
export type Example = { file: string; label: string; by: string; url: string };
export const EXAMPLES: Example[] = [
  { file: 'woman-curls.jpg', label: 'Woman with curly hair, colour', by: 'Good Faces', url: 'https://unsplash.com/photos/xmSWVeGEnJw' },
  { file: 'woman-mono.jpg', label: 'Woman with short hair, black and white', by: 'Rachel McDermott', url: 'https://unsplash.com/photos/0fN7Fxv1eWA' },
  { file: 'couple.jpg', label: 'Couple, two faces', by: 'Blake Carpenter', url: 'https://unsplash.com/photos/9ooMr_r7BlY' },
  { file: 'pink-wall.jpg', label: 'Woman in front of a pink wall', by: 'Jimmy Fermin', url: 'https://unsplash.com/photos/bqe0J0b26RQ' },
  { file: 'black-top.jpg', label: 'Woman with curly hair in a black top', by: 'Filipp Romanovski', url: 'https://unsplash.com/photos/CGKYNN3uuVo' },
  { file: 'pinstripe.jpg', label: 'Smiling woman in a pinstriped top', by: 'Štefan Štefančík', url: 'https://unsplash.com/photos/QXevDflbl8A' },
  { file: 'blue-top.jpg', label: 'Smiling man in a patterned blue shirt', by: 'Vince Fleming', url: 'https://unsplash.com/photos/j3lf-Jn6deo' },
  { file: 'hoodie.jpg', label: 'Man in a beanie and hooded jacket', by: 'Jessica Radanavong', url: 'https://unsplash.com/photos/D6t70k8F28w' },
];

/** `n` different examples in random order: the start screen shows a fresh pick on every load */
export function pickExamples(all: Example[], n: number, random: () => number = Math.random): Example[] {
  const a = [...all];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, n);
}
