import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GoToOps, ModuleResolver, findDefinition, parseJsonc } from '../src/main/goTo.js';
import { Workspace } from '../src/main/workspace.js';
import { initRepo, makeTmpDir } from './helpers/tmpRepo.js';

/** Writes files (path → text) under `root`, making their folders. */
async function files(root: string, entries: Record<string, string>) {
  for (const [path, text] of Object.entries(entries)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

async function repo(entries: Record<string, string>) {
  const root = await initRepo(await makeTmpDir(), 'app');
  await files(root, entries);
  return { root, resolve: (from: string, spec: string) => new ModuleResolver(root).resolve(from, spec) };
}

describe('parseJsonc', () => {
  it('reads tsconfig-style JSON: comments and trailing commas, but not inside strings', () => {
    expect(parseJsonc('{\n  // the paths\n  "a": "http://x/*y*/", /* b */ "b": [1, 2,],\n}')).toEqual({ a: 'http://x/*y*/', b: [1, 2] });
  });
});

describe('ModuleResolver.matchPaths', () => {
  it('an exact key, else the wildcard with the longest prefix', () => {
    const paths = { '$lib': ['src/lib'], '$lib/*': ['src/lib/*'], '@/*': ['src/*', 'generated/*'], '@/ui/*': ['ui/*'] };
    expect(ModuleResolver.matchPaths(paths, '$lib')).toEqual(['src/lib']);
    expect(ModuleResolver.matchPaths(paths, '$lib/api')).toEqual(['src/lib/api']);
    expect(ModuleResolver.matchPaths(paths, '@/stores/user')).toEqual(['src/stores/user', 'generated/stores/user']);
    expect(ModuleResolver.matchPaths(paths, '@/ui/Button')).toEqual(['ui/Button']);
    expect(ModuleResolver.matchPaths(paths, 'svelte')).toEqual([]);
  });
});

describe('ModuleResolver.resolve', () => {
  it('relative paths: as written, with an extension, the compiled twin, or the folder index', async () => {
    const { resolve } = await repo({
      'src/routes/+page.svelte': '',
      'src/lib/Counter.svelte': '',
      'src/lib/format.ts': '',
      'src/lib/stores/index.ts': '',
      'src/lib/runes.svelte.ts': '',
      'src/app.css': '',
    });
    const from = 'src/routes/+page.svelte';
    expect(await resolve(from, '../lib/Counter.svelte')).toBe('src/lib/Counter.svelte');
    expect(await resolve(from, '../lib/format')).toBe('src/lib/format.ts');
    expect(await resolve(from, '../lib/format.js')).toBe('src/lib/format.ts');
    expect(await resolve(from, '../lib/stores')).toBe('src/lib/stores/index.ts');
    expect(await resolve(from, '../lib/runes.svelte')).toBe('src/lib/runes.svelte.ts');
    expect(await resolve(from, '../app.css?inline')).toBe('src/app.css');
    expect(await resolve(from, '../lib/missing')).toBeNull();
  });

  it("tsconfig paths, from the config that has them or its baseUrl, through extends (SvelteKit's .svelte-kit config)", async () => {
    const { resolve } = await repo({
      'tsconfig.json': '{ "extends": "./.svelte-kit/tsconfig.json", "compilerOptions": { "strict": true, } }',
      '.svelte-kit/tsconfig.json': '{ "compilerOptions": { "paths": { "$lib": ["../src/lib"], "$lib/*": ["../src/lib/*"] } } }',
      'src/lib/api.ts': '',
      'src/lib/index.ts': '',
      'web/tsconfig.json': '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
      'web/src/modules/share/share-link.ts': '',
      'web/src/components/Button.tsx': '',
    });
    expect(await resolve('src/routes/+page.svelte', '$lib/api')).toBe('src/lib/api.ts');
    expect(await resolve('src/routes/+page.svelte', '$lib')).toBe('src/lib/index.ts');
    expect(await resolve('web/src/app/page.tsx', '@/modules/share/share-link')).toBe('web/src/modules/share/share-link.ts');
    // baseUrl alone: a bare path from it.
    expect(await resolve('web/src/app/page.tsx', 'src/components/Button')).toBe('web/src/components/Button.tsx');
  });

  it("SvelteKit's $lib before .svelte-kit is generated: from the folder with svelte.config.js", async () => {
    const { resolve } = await repo({ 'svelte.config.js': 'export default {};', 'src/lib/db.ts': '' });
    expect(await resolve('src/routes/api/+server.ts', '$lib/db')).toBe('src/lib/db.ts');
  });

  it("packages: their own types, @types' when they have none, a subpath, and Node's built-ins", async () => {
    const { resolve } = await repo({
      'node_modules/svelte/package.json': '{ "types": "./types/index.d.ts", "main": "./src/index.js" }',
      'node_modules/svelte/types/index.d.ts': '',
      'node_modules/svelte/store/index.js': '',
      'node_modules/react/package.json': '{ "main": "index.js" }',
      'node_modules/react/index.js': '',
      'node_modules/@types/react/index.d.ts': '',
      'node_modules/@sveltejs/kit/package.json': '{ "exports": { ".": { "types": "./types/index.d.ts", "import": "./src/index.js" }, "./node": { "types": "./types/node.d.ts" } } }',
      'node_modules/@sveltejs/kit/types/index.d.ts': '',
      'node_modules/@sveltejs/kit/types/node.d.ts': '',
      'node_modules/@types/node/fs.d.ts': '',
      'node_modules/@types/node/fs/promises.d.ts': '',
      'packages/ui/src/Button.ts': '',
    });
    const from = 'src/routes/+page.svelte';
    expect(await resolve(from, 'svelte')).toBe('node_modules/svelte/types/index.d.ts');
    expect(await resolve(from, 'svelte/store')).toBe('node_modules/svelte/store/index.js');
    expect(await resolve(from, 'react')).toBe('node_modules/@types/react/index.d.ts');
    expect(await resolve(from, '@sveltejs/kit')).toBe('node_modules/@sveltejs/kit/types/index.d.ts');
    expect(await resolve(from, '@sveltejs/kit/node')).toBe('node_modules/@sveltejs/kit/types/node.d.ts');
    expect(await resolve(from, 'node:fs')).toBe('node_modules/@types/node/fs.d.ts');
    expect(await resolve(from, 'fs/promises')).toBe('node_modules/@types/node/fs/promises.d.ts');
    expect(await resolve(from, 'left-pad')).toBeNull();
  });

  it('never outside the repository, by a path or by a link', async () => {
    const outside = await makeTmpDir();
    await files(outside, { 'secret.ts': '' });
    const { root, resolve } = await repo({ 'src/a.ts': '' });
    await symlink(join(outside, 'secret.ts'), join(root, 'src', 'linked.ts'));
    expect(await resolve('src/a.ts', `../../../${outside.split('/').pop()}/secret`)).toBeNull();
    expect(await resolve('src/a.ts', './linked')).toBeNull();
    expect(await resolve('src/a.ts', '../.git/config')).toBeNull();
  });
});

describe('findDefinition', () => {
  const SOURCES = {
    'node_modules/svelte/package.json': '{ "types": "./types/index.d.ts" }',
    'node_modules/svelte/types/index.d.ts': "declare module 'svelte' {\n\texport function onMount<T>(fn: () => T): void;\n}\n",
    'src/lib/index.ts': "export * from './format';\nexport { default as Counter } from './Counter.svelte';\n",
    'src/lib/format.ts': '// Formats.\nexport const money = (n: number) => `${n} ₺`;\n',
    'src/lib/Counter.svelte': '<script>\n  export let start = 0;\n</script>\n',
    'src/lib/page.ts': 'export default function page() {}\n',
  };

  it("the line where the name is exported, through a package's types and export * chains", async () => {
    const { root } = await repo(SOURCES);
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: 'svelte', name: 'onMount' })).toEqual({
      ok: true,
      path: 'node_modules/svelte/types/index.d.ts',
      line: 2,
      column: 18,
      length: 7,
      exact: true,
    });
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib', name: 'money' })).toEqual({ ok: true, path: 'src/lib/format.ts', line: 2, column: 14, length: 5, exact: true });
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib/page', name: 'default' })).toMatchObject({ path: 'src/lib/page.ts', line: 1, column: 1, exact: true });
  });

  it("a component's default import, a re-export of it, or a name not found: the file at its top", async () => {
    const { root } = await repo(SOURCES);
    const top = { ok: true, path: 'src/lib/Counter.svelte', line: 1, column: 1, length: 0, exact: false };
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib/Counter.svelte', name: 'default' })).toEqual(top);
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib', name: 'Counter' })).toEqual({ ...top, path: 'src/lib/index.ts' });
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib/format', name: 'nothing' })).toEqual({ ...top, path: 'src/lib/format.ts' });
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: '../lib/format', name: null })).toEqual({ ...top, path: 'src/lib/format.ts', exact: true });
    expect(await findDefinition(root, 'src/routes/+page.svelte', { specifier: './gone', name: null })).toEqual({ ok: false, error: "Can't find ./gone" });
  });
});

describe('GoToOps', () => {
  const open: Workspace[] = [];
  afterEach(() => {
    for (const ws of open.splice(0)) ws.dispose();
  });

  it('answers only for a discovered repository, a file inside it and a well-formed question', async () => {
    const dir = await makeTmpDir();
    const root = await initRepo(dir, 'app');
    await files(root, { 'src/a.ts': 'export const a = 1;\n' });
    const ws = new Workspace({ onChange: () => undefined, statusMs: 60_000 });
    open.push(ws);
    await ws.open(dir);
    const ops = new GoToOps(ws);
    const INVALID = { ok: false, error: 'Invalid request' };
    expect(await ops.definition(dir, 'src/b.ts', { specifier: './a', name: 'a' })).toEqual({ ok: false, error: 'Unknown repository' });
    expect(await ops.definition(root, '../b.ts', { specifier: './a', name: 'a' })).toEqual(INVALID);
    expect(await ops.definition(root, 'src/b.ts', { specifier: '', name: 'a' })).toEqual(INVALID);
    expect(await ops.definition(root, 'src/b.ts', { specifier: './a\n', name: 'a' })).toEqual(INVALID);
    expect(await ops.definition(root, 'src/b.ts', { specifier: './a', name: 'a-b' })).toEqual(INVALID);
    expect(await ops.definition(root, 'src/b.ts', { specifier: './a', name: 'a' })).toEqual({ ok: true, path: 'src/a.ts', line: 1, column: 14, length: 1, exact: true });
  });
});
