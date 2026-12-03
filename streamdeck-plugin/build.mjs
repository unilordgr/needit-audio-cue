// Bundles src/ (and the Stream Deck SDK) into the single file Stream Deck runs: <plugin>.sdPlugin/bin/plugin.js
import { build } from 'esbuild';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

export const PLUGIN_DIR = 'com.needitcreative.audiocue.sdPlugin';
const out = `${PLUGIN_DIR}/bin`;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['src/plugin.js'],
  outfile: `${out}/plugin.js`,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  // `ws` is CommonJS and asks for Node's built-ins with require(); an ES module has to be given one
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  external: ['bufferutil', 'utf-8-validate'],   // optional speed-ups of `ws`; it works without them
  legalComments: 'none',
  logLevel: 'warning',
});
// Stream Deck starts bin/plugin.js with Node; this tells Node the file is an ES module.
writeFileSync(`${out}/package.json`, '{ "type": "module" }\n');
console.log(`built ${out}/plugin.js`);
