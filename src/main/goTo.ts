// ⌘-click in the editor: the file an import names, and where in it a name is exported. Modules are found as
// TypeScript and bundlers find them (relative paths, an extension or an index, tsconfig/jsconfig `paths`,
// SvelteKit's `$lib`, node_modules), without running anything; every file read or returned stays inside the
// repository.
import { open, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { locateInRepo, readAtMost, readRepoFile, staysInside } from '../git/files.js';
import type { DefinitionQuery, DefinitionResult } from '../shared/api.js';
import { exportOf, isName, lineColumn, reexportsOf } from '../shared/codeNav.js';
import type { Workspace } from './workspace.js';

/** Tried after a path without its extension, in this order; then the same in the folder's `index`. */
export const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.svelte', '.vue', '.json'];
/** An import written with the extension a TypeScript file will have once compiled (`./a.js` for `a.ts`). */
const COMPILED: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };
const SVELTE_CONFIGS = ['svelte.config.js', 'svelte.config.mjs', 'svelte.config.ts', 'svelte.config.cjs'];
/** A config file larger than this isn't one. */
const MAX_CONFIG_BYTES = 1_048_576;
/** `export * from` chains are followed this deep. */
const MAX_DEPTH = 3;
/** And this many of them from one file. */
const MAX_FOLLOWED = 20;
const MAX_SPECIFIER = 500;

/** The path relative to `root`, if it is inside it (as written; links are checked at the end). */
function within(root: string, abs: string): string | null {
  const rel = relative(root, abs);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) ? rel : null;
}

const isFile = (path: string) => stat(path).then((info) => info.isFile(), () => false);
const isDir = (path: string) => stat(path).then((info) => info.isDirectory(), () => false);

/** JSON with comments and trailing commas, as tsconfig.json allows. */
export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 1;
    } else out += char;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** A config file inside the repository, read and parsed; null if it isn't one. */
async function readJson(root: string, abs: string): Promise<Record<string, unknown> | null> {
  if (!within(root, abs)) return null;
  try {
    const handle = await open(abs, 'r');
    try {
      const data = await readAtMost(handle, MAX_CONFIG_BYTES + 1);
      if (data.length > MAX_CONFIG_BYTES) return null;
      const value = parseJsonc(data.toString('utf8'));
      return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** The folders from `dir` up to the repository's root, nearest first. */
function* upTo(root: string, dir: string): Generator<string> {
  for (let current = dir; ; current = dirname(current)) {
    if (current !== root && !within(root, current)) return;
    yield current;
    if (current === root) return;
  }
}

/** The first string among an `exports` entry's conditions, in the order given (they nest). */
function condition(value: unknown, keys: string[]): string | null {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  for (const key of keys) {
    const found = condition((value as Record<string, unknown>)[key], keys);
    if (found) return found;
  }
  return null;
}

const TYPES = ['types', 'typings'];
const CODE = ['svelte', 'import', 'module', 'default', 'require', 'node'];

/** A package's entry for `subpath` ('.' for the package itself) from its `exports`, preferring the types. */
function exported(pkg: Record<string, unknown>, subpath: string, keys: string[]): string | null {
  const exports = pkg.exports;
  if (subpath === '.' && typeof exports === 'string') return exports;
  if (typeof exports !== 'object' || exports === null || Array.isArray(exports)) return null;
  const entries = exports as Record<string, unknown>;
  const hasPaths = Object.keys(entries).some((key) => key.startsWith('.'));
  return condition(hasPaths ? entries[subpath] : subpath === '.' ? entries : undefined, keys);
}

/** `paths` and where they are relative to: `baseUrl` when set, else the folder of the config that has them. */
interface CompilerPaths {
  paths: Record<string, unknown> | null;
  base: string | null;
  baseUrl: string | null;
}

export class ModuleResolver {
  /** Config files read during one lookup. */
  private readonly configs = new Map<string, Promise<Record<string, unknown> | null>>();

  constructor(private readonly root: string) {}

  private json(abs: string) {
    let pending = this.configs.get(abs);
    if (!pending) {
      pending = readJson(this.root, abs);
      this.configs.set(abs, pending);
    }
    return pending;
  }

  /** The file a path names, trying what TypeScript and bundlers try. */
  async file(base: string, depth = 0): Promise<string | null> {
    if (!within(this.root, base)) return null;
    if (await isFile(base)) return base;
    const ext = extname(base);
    for (const twin of COMPILED[ext] ?? []) {
      const candidate = base.slice(0, -ext.length) + twin;
      if (await isFile(candidate)) return candidate;
    }
    for (const extension of SOURCE_EXTENSIONS) if (await isFile(base + extension)) return base + extension;
    if (!(await isDir(base))) return null;
    // A folder that is a package of its own (a workspace package, or one in node_modules).
    if (depth === 0) {
      const entry = await this.packageEntry(base);
      if (entry) return entry;
    }
    for (const extension of SOURCE_EXTENSIONS) {
      const index = join(base, `index${extension}`);
      if (await isFile(index)) return index;
    }
    return null;
  }

  /** A package folder's entry: its types first, then its Svelte, ES module or main file. */
  private async packageEntry(dir: string, keys: 'types' | 'code' | 'both' = 'both'): Promise<string | null> {
    const pkg = await this.json(join(dir, 'package.json'));
    if (!pkg) return null;
    const candidates: unknown[] = [];
    if (keys !== 'code') candidates.push(pkg.types, pkg.typings, exported(pkg, '.', TYPES));
    if (keys !== 'types') candidates.push(pkg.svelte, exported(pkg, '.', [...TYPES, ...CODE]), pkg.module, pkg.main);
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate === '') continue;
      const file = await this.file(resolve(dir, candidate), 1);
      if (file) return file;
    }
    return null;
  }

  /** `pkg`, `@scope/pkg`, `pkg/sub/path` in the nearest node_modules that has it; its types, or @types' when it has none. */
  private async fromNodeModules(fromDir: string, specifier: string): Promise<string | null> {
    const builtin = specifier.startsWith('node:') ? specifier.slice('node:'.length) : null;
    const parts = (builtin === null ? specifier : `@types/node/${builtin}`).split('/');
    const scoped = parts[0]!.startsWith('@');
    const name = parts.slice(0, scoped ? 2 : 1).join('/');
    const subpath = parts.slice(scoped ? 2 : 1).join('/');
    for (const dir of upTo(this.root, fromDir)) {
      const packageDir = join(dir, 'node_modules', name);
      if (!(await isDir(packageDir))) continue;
      if (subpath !== '') {
        const pkg = await this.json(join(packageDir, 'package.json'));
        const entry = pkg ? exported(pkg, `./${subpath}`, [...TYPES, ...CODE]) : null;
        return (entry ? await this.file(resolve(packageDir, entry), 1) : null) ?? (await this.file(join(packageDir, subpath), 1));
      }
      const types = await this.packageEntry(packageDir, 'types');
      if (types) return types;
      const typed = await this.typesPackage(fromDir, name);
      if (typed) return typed;
      return (await this.packageEntry(packageDir, 'code')) ?? (await this.file(join(packageDir, 'index'), 1));
    }
    // `fs` without `node:`, when nothing in node_modules is called that.
    return builtin === null && !scoped ? this.typesPackage(fromDir, 'node', specifier) : null;
  }

  /** DefinitelyTyped's types for a package (`@types/react`, `@types/scope__pkg`); `file`: one of its files. */
  private async typesPackage(fromDir: string, name: string, file?: string): Promise<string | null> {
    const typesName = name.startsWith('@') ? name.slice(1).replace('/', '__') : name;
    for (const dir of upTo(this.root, fromDir)) {
      const typesDir = join(dir, 'node_modules', '@types', typesName);
      if (!(await isDir(typesDir))) continue;
      if (file) return this.file(join(typesDir, file), 1);
      return (await this.packageEntry(typesDir, 'types')) ?? (await this.file(join(typesDir, 'index.d.ts'), 1));
    }
    return null;
  }

  /** A `tsconfig.json` (or `jsconfig.json`) and those it extends: `paths`, and the folder they are relative to. */
  private async compilerPaths(file: string, depth = 0): Promise<CompilerPaths> {
    const none: CompilerPaths = { paths: null, base: null, baseUrl: null };
    const config = await this.json(file);
    if (!config) return none;
    let inherited = none;
    const parents = Array.isArray(config.extends) ? config.extends : [config.extends];
    if (depth < 5) {
      for (const parent of parents) {
        if (typeof parent !== 'string') continue;
        const parentFile = await this.configFile(dirname(file), parent);
        if (!parentFile) continue;
        const got = await this.compilerPaths(parentFile, depth + 1);
        inherited = { paths: got.paths ?? inherited.paths, base: got.paths ? got.base : inherited.base, baseUrl: got.baseUrl ?? inherited.baseUrl };
      }
    }
    const options = typeof config.compilerOptions === 'object' && config.compilerOptions !== null ? (config.compilerOptions as Record<string, unknown>) : {};
    const own = typeof options.paths === 'object' && options.paths !== null ? (options.paths as Record<string, unknown>) : null;
    return {
      paths: own ?? inherited.paths,
      base: own ? dirname(file) : inherited.base,
      baseUrl: typeof options.baseUrl === 'string' ? resolve(dirname(file), options.baseUrl) : inherited.baseUrl,
    };
  }

  /** The file an `extends` names: a path, or a package's config in node_modules. */
  private async configFile(dir: string, spec: string): Promise<string | null> {
    const bases = spec.startsWith('.') || spec.startsWith('/') ? [resolve(dir, spec)] : [...upTo(this.root, dir)].map((up) => join(up, 'node_modules', spec));
    for (const base of bases) {
      for (const candidate of [base, `${base}.json`, join(base, 'tsconfig.json')]) {
        if (within(this.root, candidate) && (await isFile(candidate))) return candidate;
      }
    }
    return null;
  }

  /** The nearest tsconfig.json or jsconfig.json above the importing file. */
  private async tsconfig(fromDir: string): Promise<string | null> {
    for (const dir of upTo(this.root, fromDir)) {
      for (const name of ['tsconfig.json', 'jsconfig.json']) {
        if (await isFile(join(dir, name))) return join(dir, name);
      }
    }
    return null;
  }

  /** `paths` targets for the specifier, as TypeScript matches them: an exact key, else the longest prefix before `*`. */
  static matchPaths(paths: Record<string, unknown>, specifier: string): string[] {
    const targets = (key: string, star: string | null) => {
      const list = paths[key];
      return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string').map((item) => (star === null ? item : item.replace('*', star))) : [];
    };
    if (Object.hasOwn(paths, specifier) && !specifier.includes('*')) return targets(specifier, null);
    let best: { key: string; star: string; prefix: number } | null = null;
    for (const key of Object.keys(paths)) {
      const star = key.indexOf('*');
      if (star === -1 || key.indexOf('*', star + 1) !== -1) continue;
      const prefix = key.slice(0, star);
      const suffix = key.slice(star + 1);
      if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix) || specifier.length < prefix.length + suffix.length) continue;
      if (!best || prefix.length > best.prefix) best = { key, star: specifier.slice(prefix.length, specifier.length - suffix.length), prefix: prefix.length };
    }
    return best ? targets(best.key, best.star) : [];
  }

  /**
   * The file `specifier` names, imported from `from` (relative to the repository), as a path relative to
   * the repository; null if it can't be found there.
   */
  async resolve(from: string, specifier: string): Promise<string | null> {
    const spec = specifier.replace(/[?#].*$/, '');
    if (spec === '') return null;
    const fromDir = dirname(join(this.root, from));
    const found = await this.find(fromDir, spec);
    const rel = found ? within(this.root, found) : null;
    if (!rel) return null;
    const located = await locateInRepo(this.root, rel);
    return located.ok ? rel.split(sep).join('/') : null;
  }

  private async find(fromDir: string, spec: string): Promise<string | null> {
    if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) return this.file(resolve(fromDir, spec));
    // Vite: `/src/app.css` is from the project's folder.
    if (spec.startsWith('/')) {
      for (const dir of upTo(this.root, fromDir)) {
        if (await isFile(join(dir, 'package.json'))) return this.file(join(dir, spec));
      }
      return this.file(join(this.root, spec));
    }
    const config = await this.tsconfig(fromDir);
    const compiler = config ? await this.compilerPaths(config) : null;
    if (compiler?.paths) {
      const base = compiler.baseUrl ?? compiler.base!;
      for (const target of ModuleResolver.matchPaths(compiler.paths, spec)) {
        const file = await this.file(resolve(base, target));
        if (file) return file;
      }
    }
    // SvelteKit's $lib, when .svelte-kit's tsconfig isn't generated yet.
    if (spec === '$lib' || spec.startsWith('$lib/')) {
      for (const dir of upTo(this.root, fromDir)) {
        for (const name of SVELTE_CONFIGS) {
          if (await isFile(join(dir, name))) return this.file(join(dir, 'src', 'lib', spec.slice('$lib'.length)));
        }
      }
    }
    if (compiler?.baseUrl) {
      const file = await this.file(resolve(compiler.baseUrl, spec));
      if (file) return file;
    }
    return this.fromNodeModules(fromDir, spec);
  }
}

const UNKNOWN_REPO: DefinitionResult = { ok: false, error: 'Unknown repository' };
const INVALID: DefinitionResult = { ok: false, error: 'Invalid request' };

/** The page's question, checked: a module's specifier, and a name it exports or null for the module itself. */
function queryOf(value: unknown): DefinitionQuery | null {
  if (typeof value !== 'object' || value === null) return null;
  const { specifier, name } = value as Record<string, unknown>;
  if (typeof specifier !== 'string' || specifier === '' || specifier.length > MAX_SPECIFIER || /[\0\n\r]/.test(specifier)) return null;
  if (name !== null && (typeof name !== 'string' || (name !== 'default' && !isName(name)))) return null;
  return { specifier, name };
}

/**
 * Where an import goes: the module's file, and in it the line exporting the name (following `export … from`
 * a few files deep). Only the file, at its top, when the name isn't found: better than nothing.
 */
export async function findDefinition(root: string, from: string, query: DefinitionQuery, depth = 0): Promise<DefinitionResult> {
  const resolver = new ModuleResolver(root);
  const path = await resolver.resolve(from, query.specifier);
  if (!path) return { ok: false, error: `Can't find ${query.specifier}` };
  const top: DefinitionResult = { ok: true, path, line: 1, column: 1, length: 0, exact: query.name === null };
  if (query.name === null) return top;
  const content = await readRepoFile(root, path);
  if (!content.ok || content.kind !== 'text') return top;
  const found = exportOf(content.text, query.name);
  if (found) return { ok: true, path, ...lineColumn(content.text, found.offset), length: found.length, exact: true };
  if (depth < MAX_DEPTH) {
    for (const next of reexportsOf(content.text, query.name).slice(0, MAX_FOLLOWED)) {
      const result = await findDefinition(root, path, { specifier: next.specifier, name: next.name }, depth + 1);
      if (result.ok && result.exact) return result;
    }
  }
  return top;
}

/** ⌘-click's lookups for the page: a discovered repository, a file in it, and a well-formed question. */
export class GoToOps {
  constructor(private readonly ws: Workspace) {}

  async definition(repoPath: unknown, fromPath: unknown, query: unknown): Promise<DefinitionResult> {
    const repo = typeof repoPath === 'string' ? this.ws.repo(repoPath) : null;
    if (!repo) return UNKNOWN_REPO;
    const checked = queryOf(query);
    if (!staysInside(fromPath) || !checked) return INVALID;
    return findDefinition(repo.path, fromPath, checked);
  }
}
