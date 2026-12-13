// Rasterizes the Numbers and Kana glyphs for src/glitch/font.ts from Noto Sans
// Mono CJK JP. Run by hand after changing the glyph list or sizes:
//   npx tsx scripts/make-glyphs.ts > /tmp/glyphs.txt
// The font file is not shipped; only the 1-bit data it prints is committed.
import { execFileSync } from 'node:child_process';

const FONT = '/usr/share/fonts/google-noto-sans-mono-cjk-vf-fonts/NotoSansMonoCJK-VF.ttc';
const POINTSIZE = 80;
// 50% drops 1 px strokes after the downsample; 30% keeps thin kana legs.
const THRESHOLD = 30;

// Half-width katakana: the 46 basic kana plus the long-vowel mark.
const KANA = 'ｦｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝｰ';

// The prototype's 5x7 ramp, in the order of its characters.
const SYMBOLS: [string, string][] = [
  [' ', '00000/00000/00000/00000/00000/00000/00000'],
  ['.', '00000/00000/00000/00000/00000/00100/00100'],
  [':', '00000/00100/00100/00000/00100/00100/00000'],
  ['-', '00000/00000/00000/11111/00000/00000/00000'],
  ['=', '00000/00000/11111/00000/11111/00000/00000'],
  ['+', '00000/00100/00100/11111/00100/00100/00000'],
  ['*', '00000/10101/01110/11111/01110/10101/00000'],
  ['#', '01010/01010/11111/01010/11111/01010/01010'],
  ['%', '11001/11010/00100/01000/10000/01011/10011'],
  ['@', '01110/10001/10111/10101/10111/10000/01110'],
];

const ink = (spec: string) => spec.replace(/[^1]/g, '').length;

/** Render one character, shrunk to fit w x h and centered on a black cell. */
function render(ch: string, w: number, h: number): string {
  const raw = execFileSync(
    'magick',
    [
      '-background', 'black', '-fill', 'white',
      '-font', FONT, '-pointsize', String(POINTSIZE),
      `label:${ch}`,
      '-trim', '+repage',
      '-colorspace', 'gray',
      '-resize', `${w}x${h}`,
      '-gravity', 'center', '-background', 'black', '-extent', `${w}x${h}`,
      '-threshold', `${THRESHOLD}%`,
      '-depth', '8',
      'gray:-',
    ],
    { maxBuffer: 1 << 20 },
  );
  const rows: string[] = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += raw[y * w + x] > 127 ? '1' : '0';
    rows.push(row);
  }
  return rows.join('/');
}

/** Sort by ink, lightest first, keeping the source order for equal counts. */
function byInk(specs: [string, string][]): [string, string][] {
  return specs.slice().sort((a, b) => ink(a[1]) - ink(b[1]));
}

const numbers = byInk(
  Array.from('0123456789', (ch) => [ch, render(ch, 6, 10)] as [string, string]),
);
const kana = byInk(Array.from(KANA, (ch) => [ch, render(ch, 10, 10)] as [string, string]));
const binary = byInk(numbers.filter(([ch]) => ch === '0' || ch === '1'));

function block(name: string, w: number, h: number, specs: [string, string][]): string {
  const lines = specs.map(([ch, spec]) => `    '${spec}', // ${ch}`);
  return `  ${name}: glyphs(${w}, ${h}, [\n${lines.join('\n')}\n  ]),`;
}

console.log(`export const GLYPHS: Record<AsciiChars, Glyph[]> = {`);
console.log(block('symbols', 5, 7, byInk(SYMBOLS)));
console.log(block('numbers', 6, 10, numbers));
console.log(block('binary', 6, 10, binary));
console.log(block('kana', 10, 10, kana));
console.log(`};`);
