import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import path from 'path';
import os from 'os';
import { getDataRoot } from '../data-root';
import { forgetModuleManifestForTests, moduleManifest, moduleManifestState, readManifestState, startModuleManifest } from '../module-manifest-file';
import { silenceConsole } from '@/test-utils';

silenceConsole();

const dataFile = () => path.join(getDataRoot(), 'data', 'modules.json');
const scratch = path.join(os.tmpdir(), `hs-modules-file-${process.pid}`);
const operatorFile = path.join(scratch, 'operator.json');

function write(file: string, content: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
}

beforeEach(() => {
  forgetModuleManifestForTests();
  rmSync(dataFile(), { force: true });
  rmSync(scratch, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dataFile(), { force: true });
  rmSync(scratch, { recursive: true, force: true });
  forgetModuleManifestForTests();
});

describe('with no file', () => {
  it('offers everything and marks nothing', () => {
    expect(readManifestState({})).toEqual({ manifest: null, from: null, unknown: [], error: null, hash: '' });
    expect(moduleManifest()).toBeNull();
  });
});

describe('data/modules.json', () => {
  it('is read, with a mark that follows its lists', () => {
    write(dataFile(), { version: 1, modules: { except: ['dad-joke'] } });
    const first = readManifestState({});
    expect(first.from).toBe('data');
    expect(first.manifest).toEqual({ modules: { mode: 'except', names: ['dad-joke'] } });
    expect(first.hash).toMatch(/^[0-9a-f]{8}$/);

    write(dataFile(), { version: 1, modules: { except: ['dad-joke', 'quote'] } });
    expect(readManifestState({}).hash).not.toBe(first.hash);
  });

  it('is read once: a change waits for a restart', () => {
    write(dataFile(), { version: 1, modules: { except: ['dad-joke'] } });
    expect(moduleManifestState().manifest?.modules?.names).toEqual(['dad-joke']);
    write(dataFile(), { version: 1, modules: { except: ['quote'] } });
    expect(moduleManifestState().manifest?.modules?.names).toEqual(['dad-joke']);
  });

  it('offers everything when it cannot be read, and says why', () => {
    write(dataFile(), '{ "version": 1, ');
    const broken = readManifestState({});
    expect(broken.manifest).toBeNull();
    expect(broken.from).toBe('data');
    expect(broken.error).toMatch(/JSON/);

    write(dataFile(), { version: 1, modules: { only: ['clock'], except: ['text'] } });
    expect(readManifestState({}).error).toMatch(/both/);
  });

  it('keeps names it does not know for the Status page', () => {
    write(dataFile(), { version: 1, modules: { except: ['hologram'] } });
    expect(readManifestState({}).unknown).toEqual(['hologram']);
  });

  it('does not stop the hub when it is broken', () => {
    write(dataFile(), 'nonsense');
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    startModuleManifest();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('the file HS_MODULES_FILE names', () => {
  it('wins over the one in data, which is then not looked at', () => {
    write(dataFile(), { version: 1 });
    write(operatorFile, { version: 1, sources: { only: ['librewxr'] } });
    const state = readManifestState({ HS_MODULES_FILE: operatorFile });
    expect(state.from).toBe('operator');
    expect(state.manifest).toEqual({ sources: { mode: 'only', names: ['librewxr'] } });
  });

  it('offers nothing when it is missing or broken', () => {
    const missing = readManifestState({ HS_MODULES_FILE: operatorFile });
    expect(missing.error).toBeTruthy();
    expect(missing.manifest).toEqual({ modules: { mode: 'only', names: [] }, sources: { mode: 'only', names: [] } });

    write(operatorFile, { version: 1, modules: 'clock' });
    expect(readManifestState({ HS_MODULES_FILE: operatorFile }).manifest?.modules).toEqual({ mode: 'only', names: [] });
  });

  it('stops the hub from starting when it cannot be used', () => {
    vi.stubEnv('HS_MODULES_FILE', operatorFile);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    startModuleManifest();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('starts the hub when it is good', () => {
    write(operatorFile, { version: 1, modules: { except: ['news'] } });
    vi.stubEnv('HS_MODULES_FILE', operatorFile);
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    startModuleManifest();
    expect(exit).not.toHaveBeenCalled();
    expect(moduleManifest()).toEqual({ modules: { mode: 'except', names: ['news'] } });
  });
});
