#!/usr/bin/env node
// Registers the bridge as a native messaging host, so the extension can reach
// local ACP agents. Chrome starts the host with a bare environment, so this
// writes a small launcher that restores the PATH the agents are found on.
//
//   npm run bridge:install                     the extension loaded from dist/
//   npm run bridge:install -- --id <id> ...    an extension loaded from elsewhere
//   npm run bridge:uninstall
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST_NAME = 'com.interline.bridge';
const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);

// Chrome names an unpacked extension after a hash of the folder it was loaded from.
export function unpackedId(folder) {
  const hex = createHash('sha256').update(realpathSync(folder)).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

function browserDirs() {
  const home = homedir();
  if (platform() === 'darwin') {
    const support = join(home, 'Library', 'Application Support');
    return ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Dev', 'Google/Chrome Canary', 'Chromium',
      'Microsoft Edge', 'BraveSoftware/Brave-Browser', 'Arc/User Data', 'Vivaldi'].map((dir) => join(support, dir));
  }
  const config = join(home, '.config');
  return ['google-chrome', 'google-chrome-beta', 'google-chrome-unstable', 'chromium', 'microsoft-edge',
    'BraveSoftware/Brave-Browser', 'vivaldi'].map((dir) => join(config, dir));
}

// Homebrew's node lives in a versioned Cellar folder that an upgrade removes;
// the same binary reached through PATH (like /opt/homebrew/bin/node) stays put.
function stableNode() {
  const real = realpathSync(process.execPath);
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir || dir.includes('node_modules')) continue;
    const candidate = join(dir, 'node');
    try {
      if (realpathSync(candidate) === real && !candidate.includes('/Cellar/')) return candidate;
    } catch {}
  }
  return process.execPath;
}

function launcher() {
  // npm puts node_modules/.bin first; the agents never live there.
  const node = stableNode();
  const path = [dirname(node), ...(process.env.PATH ?? '').split(delimiter)]
    .filter((dir, i, all) => dir && !dir.includes('node_modules') && all.indexOf(dir) === i)
    .join(delimiter);
  const quote = (value) => `'${value.replaceAll("'", `'\\''`)}'`;
  return `#!/bin/sh\n# Written by bridge/install.mjs.\nexport PATH=${quote(path)}\nexec ${quote(node)} ${quote(join(here, 'host.mjs'))} "$@"\n`;
}

function parseArgs(argv) {
  const options = { ids: [], dirs: [], uninstall: false, launcher: join(here, 'interline-bridge') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--id') options.ids.push(argv[++i]);
    else if (argv[i] === '--browser-dir') options.dirs.push(argv[++i]);
    else if (argv[i] === '--uninstall') options.uninstall = true;
    // Tests keep their launcher out of the project.
    else if (argv[i] === '--launcher') options.launcher = argv[++i];
    else throw new Error(`Unknown option ${argv[i]}`);
  }
  return options;
}

function main() {
  if (platform() === 'win32') {
    console.error('Windows registers native hosts in the registry, which this script does not do yet.');
    process.exit(1);
  }
  const options = parseArgs(process.argv.slice(2));
  const dirs = options.dirs.length ? options.dirs : browserDirs().filter((dir) => existsSync(dir));
  const hostFile = (dir) => join(dir, 'NativeMessagingHosts', `${HOST_NAME}.json`);

  if (options.uninstall) {
    for (const dir of dirs) rmSync(hostFile(dir), { force: true });
    rmSync(options.launcher, { force: true });
    console.log(`Removed the bridge from ${dirs.length} browser profile folder(s).`);
    return;
  }

  const ids = options.ids.length ? options.ids : existsSync(join(root, 'dist')) ? [unpackedId(join(root, 'dist'))] : [];
  if (!ids.length) {
    console.error('Run npm run build first, or pass the extension ID from chrome://extensions with --id.');
    process.exit(1);
  }
  if (!dirs.length) {
    console.error('No Chrome, Edge, Brave, Arc or Vivaldi profile folder was found.');
    process.exit(1);
  }

  const command = options.launcher;
  writeFileSync(command, launcher());
  chmodSync(command, 0o755);
  const manifest = {
    name: HOST_NAME,
    description: 'Interline bridge to local ACP agents',
    path: command,
    type: 'stdio',
    allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
  };
  for (const dir of dirs) {
    mkdirSync(join(dir, 'NativeMessagingHosts'), { recursive: true });
    writeFileSync(hostFile(dir), `${JSON.stringify(manifest, null, 2)}\n`);
  }
  console.log(`Bridge registered for extension ${ids.join(', ')} in:`);
  for (const dir of dirs) console.log(`  ${dir}`);
  console.log('Reload the extension, then pick an agent under Settings > Translation engine.');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
