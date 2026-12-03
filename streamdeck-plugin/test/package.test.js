// The plugin as a package: the manifest, the code, the files and the documentation have to agree with each other, because
// Stream Deck matches them by name and a mismatch only shows as "the key does nothing" on a user's desk.
import fs from 'node:fs';
import path from 'node:path';

import { NEXT_CUE_UUID, PLAY_CUE_UUID, STOP_ALL_UUID } from '../src/actions/cues.js';
import { MASTER_UUID } from '../src/actions/master.js';
import { PAD_UUID } from '../src/actions/pad.js';
import { PLUGIN_DIR, ROOT, UUID, reporter } from './helpers.js';

const t = reporter('streamdeck plugin package');
const { check } = t;
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const manifest = JSON.parse(read(PLUGIN_DIR, 'manifest.json'));
const pkg = JSON.parse(read(ROOT, 'streamdeck-plugin', 'package.json'));
const INSTALLER = `${UUID}.streamDeckPlugin`;

check('the plugin folder is named after the plugin\'s UUID, as Stream Deck requires', manifest.UUID === UUID && path.basename(PLUGIN_DIR) === `${UUID}.sdPlugin`, [manifest.UUID, path.basename(PLUGIN_DIR)]);
const inManifest = manifest.Actions.map(a => a.UUID).sort(), inCode = [PAD_UUID, NEXT_CUE_UUID, PLAY_CUE_UUID, STOP_ALL_UUID, MASTER_UUID].sort();
check('every action in the manifest has code behind it and the other way round, and each is named under the plugin\'s UUID',
  inManifest.join() === inCode.join() && inCode.every(u => u.startsWith(UUID + '.')) && new Set(inCode).size === 5, { inManifest, inCode });
check('the manifest\'s version is the package version', manifest.Version === `${pkg.version}.0`, [manifest.Version, pkg.version]);
check('it asks for what the SDK it is built with needs: Stream Deck 7.1 or newer, SDK version 3, a Node.js version Stream Deck ships, Windows and macOS',
  manifest.SDKVersion === 3 && manifest.Software.MinimumVersion === '7.1' && ['20', '24'].includes(manifest.Nodejs.Version) && manifest.Nodejs.Debug === undefined
  && manifest.OS.map(o => o.Platform).sort().join() === 'mac,windows' && manifest.CodePath === 'bin/plugin.js', manifest.Nodejs);

const exists = rel => fs.existsSync(path.join(PLUGIN_DIR, rel));
const image = rel => ['.svg', '.png'].some(ext => exists(rel + ext));
const images = [manifest.Icon, manifest.CategoryIcon, ...manifest.Actions.flatMap(a => [a.Icon, ...a.States.map(s => s.Image), a.Encoder?.Icon].filter(Boolean))];
const pages = [manifest.PropertyInspectorPath, ...manifest.Actions.map(a => a.PropertyInspectorPath).filter(Boolean)];
check('every image and settings page the manifest names is in the folder', images.every(image) && pages.every(exists) && exists('imgs/plugin/icon@2x.png'), { missing: [...images.filter(i => !image(i)), ...pages.filter(p => !exists(p))] });
check('every key has a default look and a title style, and only Master Volume is offered for dials', manifest.Actions.every(a => a.States.length === 1 && a.States[0].FontSize === 9 && ['middle', 'bottom'].includes(a.States[0].TitleAlignment))
  && manifest.Actions.filter(a => a.Controllers.includes('Encoder')).map(a => a.UUID).join() === MASTER_UUID && manifest.Actions.find(a => a.UUID === MASTER_UUID).Encoder.layout === '$B1', null);

const ui = fs.readdirSync(path.join(PLUGIN_DIR, 'ui')).map(f => [f, read(PLUGIN_DIR, 'ui', f)]);
check('the settings pages are self-contained: no script, style, font or image from the network, and no library to download',
  ui.every(([, s]) => !/https?:\/\//.test(s) && !/\b(?:src|href)=["'](?!pi\.(?:js|css)["'])/.test(s)) && ui.some(([f]) => f === 'pi.js'), ui.filter(([, s]) => /https?:\/\//.test(s)).map(([f]) => f));

const bundle = exists('bin/plugin.js') ? read(PLUGIN_DIR, 'bin', 'plugin.js') : '';
check('the built plugin is one file with the SDK inside it, and it carries nothing of the machine that built it (no home-folder paths)',
  bundle.length > 100000 && bundle.includes('registerAction') && !/\/home\/|\/Users\/|C:\\\\Users/.test(bundle) && read(PLUGIN_DIR, 'bin', 'package.json').includes('"module"'), bundle.length);
check('the plugin talks only to this computer: the app on 127.0.0.1 and Stream Deck on 127.0.0.1 — its own code names no other host',
  ['app-link.js', 'render.js', 'plugin.js'].every(f => !/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(read(ROOT, 'streamdeck-plugin', 'src', f))) && read(ROOT, 'streamdeck-plugin', 'src', 'app-link.js').split("host: '127.0.0.1'").length === 3, null);
check('logs are kept out of the installer', read(PLUGIN_DIR, '.sdignore').split('\n').includes('logs/'), read(PLUGIN_DIR, '.sdignore'));

const readme = read(ROOT, 'README.md'), buildYml = read(ROOT, '.github', 'workflows', 'build.yml'), testYml = read(ROOT, '.github', 'workflows', 'test.yml'), remoteMd = read(ROOT, 'docs', 'REMOTE.md');
check('the README links to the installer under the name the release really carries, and the release workflow builds and attaches it',
  readme.includes(`/releases/latest/download/${INSTALLER}`) && buildYml.includes(INSTALLER) && /npm run pack/.test(buildYml) && remoteMd.includes(INSTALLER), INSTALLER);
check('the plugin\'s tests run on every pull request', /streamdeck-plugin/.test(testYml) && /npm test/.test(testYml.split('streamdeck-plugin').slice(1).join('')), null);
check('the plugin is not packed into the desktop app', !JSON.parse(read(ROOT, 'package.json')).build.files.some(f => /streamdeck/.test(f)), null);
t.finish();
