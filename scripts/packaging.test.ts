import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assetMatches } from '@shared/update';
import { findInstaller, MAC, SUMS, WINDOWS, writeSums } from './release-assets.cjs';

const tauri = resolve(__dirname, '../src-tauri');
/** With LF line ends: git checks text files out with CRLF on Windows */
const text = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const read = (file: string): string => text(join(tauri, file));

describe('release files', () => {
  it('have the names that released apps look for', () => {
    expect([MAC, WINDOWS, SUMS]).toEqual(['Juke-APM-mac-arm64.dmg', 'Juke-APM-Setup-win-x64.exe', 'SHA256SUMS.txt']);
    expect(assetMatches(MAC, 'darwin', 'arm64')).toBe(true);
    expect(assetMatches(WINDOWS, 'win32', 'x64')).toBe(true);
  });

  it('are listed in SHA256SUMS.txt, and only those that are there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'juke-release-'));
    writeFileSync(join(dir, WINDOWS), 'abc');
    writeFileSync(join(dir, 'other.txt'), 'x');
    expect(writeSums(dir)).toEqual([WINDOWS]);
    expect(readFileSync(join(dir, SUMS), 'utf8')).toBe(`ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  ${WINDOWS}\n`);
  });

  it('take the Windows installer of the current version', () => {
    const dir = mkdtempSync(join(tmpdir(), 'juke-nsis-'));
    expect(findInstaller(join(dir, 'missing'), '0.3.0')).toBeNull();
    mkdirSync(join(dir, 'nsis'));
    for (const v of ['0.2.0', '0.3.0']) writeFileSync(join(dir, 'nsis', `Juke APM_${v}_x64-setup.exe`), v);
    expect(findInstaller(join(dir, 'nsis'), '0.3.0')).toBe(join(dir, 'nsis', 'Juke APM_0.3.0_x64-setup.exe'));
    expect(findInstaller(join(dir, 'nsis'), '0.4.0')).toBeNull();
  });
});

describe('version', () => {
  it('is the same everywhere: the update check compares it with the latest release', () => {
    const root = (file: string): string => text(resolve(__dirname, '..', file));
    const { version } = JSON.parse(root('package.json'));
    const lock = JSON.parse(root('package-lock.json'));
    expect([lock.version, lock.packages[''].version]).toEqual([version, version]);
    expect(read('Cargo.toml')).toContain(`name = "juke-apm"\nversion = "${version}"`);
    expect(read('Cargo.lock')).toContain(`name = "juke-apm"\nversion = "${version}"`);
    // The bundles and the app itself (package_info) take it from package.json
    expect(JSON.parse(read('tauri.conf.json')).version).toBe('../package.json');
  });
});

describe('Windows installer hook', () => {
  const hooks = read('windows/hooks.nsh');

  it('looks for the uninstall entry of the Electron installer', () => {
    // electron-builder: UUID v5 of the app id in its own namespace
    const namespace = Buffer.from('50e065bc313411e69bab38c9862bdaf3', 'hex');
    const hash = createHash('sha1').update(namespace).update(JSON.parse(read('tauri.conf.json')).identifier).digest();
    hash[6] = (hash[6] & 0x0f) | 0x50;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    const id = hash.toString('hex', 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
    expect(hooks).toContain(`!define ELECTRON_KEY "${id}"`);
  });

  it('removes the launch-at-login entry that the app writes', () => {
    const name = /value = L"([^"]+)"/.exec(read('native/shim.c'))?.[1];
    expect(hooks).toContain(`!define RUN_VALUE "${name}"`);
  });

  it('stops and removes the process that waits for the League client', () => {
    const { identifier } = JSON.parse(read('tauri.conf.json'));
    expect(hooks).toContain(`!define WATCH_NAME "${identifier}.client-watch"`);
    expect(read('src/client_watch.rs')).toContain('format!("{identifier}.client-watch")');
  });

  it('never asks the old uninstaller to delete the matches', () => {
    const code = hooks.split('\n').filter((l) => !l.trim().startsWith(';')).join('\n');
    expect(code).toContain('/KEEP_APP_DATA');
    expect(code).not.toContain('--delete-app-data');
  });
});
