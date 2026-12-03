import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const to = join(root, "public/fonts");
mkdirSync(to, { recursive: true });

const families = [
  ["carlito", "carlito", "carlito"],
  ["tinos", "tinos", "tinos"],
  ["dejavu-serif", "dejavu-serif", "dejavu-serif"],
  ["dejavu-sans", "dejavu-sans", "dejavu-sans"],
];
const weights = [
  ["400-normal", "400"],
  ["400-italic", "400-italic"],
  ["700-normal", "700"],
  ["700-italic", "700-italic"],
];

for (const [pkg, prefix, served] of families) {
  const from = join(root, `node_modules/@fontsource/${pkg}/files`);
  for (const [src, dst] of weights) {
    for (const ext of ["woff2", "woff"]) {
      copyFileSync(join(from, `${prefix}-latin-${src}.${ext}`), join(to, `${served}-${dst}.${ext}`));
    }
  }
  copyFileSync(join(root, `node_modules/@fontsource/${pkg}/LICENSE`), join(to, `${served}-OFL.txt`));
}

const cmuFrom = join(root, "node_modules/computer-modern/fonts");
const cmuWeights = [
  ["500-roman", "400"],
  ["500-italic", "400-italic"],
  ["700-roman", "700"],
  ["700-italic", "700-italic"],
];
for (const [src, dst] of cmuWeights) {
  for (const ext of ["woff2", "ttf"]) {
    copyFileSync(join(cmuFrom, `cmu-serif-${src}.${ext}`), join(to, `cmu-serif-${dst}.${ext}`));
  }
}
copyFileSync(join(root, "node_modules/computer-modern/OFL.txt"), join(to, "cmu-serif-OFL.txt"));

console.log(`Copied fonts to ${to}`);
