// Finding one's way in TypeScript, JavaScript and Svelte by their text: a file's imports, the name under the
// cursor, where a name is declared or exported. No parser and no types: what a ⌘-click can go by. Pure functions.

const NAME = '[A-Za-z_$][\\w$]*';
const IS_NAME = new RegExp(`^${NAME}$`);

/** A name a file imports: `local` as the file uses it, `imported` as the module exports it ('default', or '*' for the module itself). */
export interface ImportBinding {
  local: string;
  imported: string;
  /** Where `local` is written in the import (text offsets). */
  start: number;
  end: number;
}

/** An import, `export … from`, `import()` or `require()`: the module it names and the names it brings in. */
export interface ImportRef {
  specifier: string;
  /** Where the specifier is written, without its quotes. */
  start: number;
  end: number;
  bindings: ImportBinding[];
}

export const isName = (value: string) => IS_NAME.test(value);

/** The names in an import's clause (`X, { a, b as c }`, `* as ns`); `base`: the clause's offset in the text. */
function bindingsOf(clause: string, base: number): ImportBinding[] {
  const bindings: ImportBinding[] = [];
  const brace = clause.indexOf('{');
  const head = brace === -1 ? clause : clause.slice(0, brace);
  const namespace = new RegExp(`\\*\\s*as\\s+(${NAME})`, 'd').exec(head);
  if (namespace) bindings.push({ local: namespace[1]!, imported: '*', start: base + namespace.indices![1]![0], end: base + namespace.indices![1]![1] });
  const fallback = new RegExp(`^\\s*(${NAME})\\s*(?:,|$)`, 'd').exec(head);
  if (fallback) bindings.push({ local: fallback[1]!, imported: 'default', start: base + fallback.indices![1]![0], end: base + fallback.indices![1]![1] });
  if (brace !== -1) {
    const close = clause.indexOf('}', brace);
    const list = clause.slice(brace + 1, close === -1 ? undefined : close);
    for (const item of list.matchAll(new RegExp(`(?:\\btype\\s+)?(${NAME})(?:\\s+as\\s+(${NAME}))?`, 'dg'))) {
      const at = item.indices![item[2] !== undefined ? 2 : 1]!;
      bindings.push({ local: item[2] ?? item[1]!, imported: item[1]!, start: base + brace + 1 + at[0], end: base + brace + 1 + at[1] });
    }
  }
  return bindings;
}

/** Every module the text names, with what it imports from each. Anything that looks like an import counts. */
export function importsOf(text: string): ImportRef[] {
  const refs: ImportRef[] = [];
  const seen = new Set<number>();
  const add = (specifier: string, start: number, bindings: ImportBinding[] = []) => {
    if (seen.has(start)) return;
    seen.add(start);
    refs.push({ specifier, start, end: start + specifier.length, bindings });
  };
  // import X, { a as b } from 'x'; import * as ns from 'x'; import type { T } from 'x'
  for (const match of text.matchAll(/\bimport\s+(?:type\s+)?([^;'"`()]*?)\s*\bfrom\s*(['"])([^'"\n]+)\2/dg)) {
    add(match[3]!, match.indices![3]![0], bindingsOf(match[1]!, match.indices![1]![0]));
  }
  // import 'x'; import('x'); require('x'); export … from 'x'
  for (const match of text.matchAll(/\bimport\s*(['"])([^'"\n]+)\1/dg)) add(match[2]!, match.indices![2]![0]);
  for (const match of text.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*\)/dg)) add(match[2]!, match.indices![2]![0]);
  for (const match of text.matchAll(/\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/dg)) {
    add(match[2]!, match.indices![2]![0]);
  }
  return refs.sort((a, b) => a.start - b.start);
}

const escape = (value: string) => value.replace(/[$]/g, '\\$');

/** Where `name` is declared in the text (the offset of the name), or null. The first declaration wins. */
export function declarationOf(text: string, name: string): number | null {
  if (!isName(name)) return null;
  const n = escape(name);
  const patterns = [
    // function x, function* x, class X, interface X, type X, enum X, namespace X
    new RegExp(`\\b(?:function\\s*\\*?|class|interface|type|enum|namespace)\\s+(${n})(?![\\w$])`, 'd'),
    // const x, let x, var x
    new RegExp(`\\b(?:const|let|var)\\s+(${n})(?![\\w$])`, 'd'),
    // const { a, x } = …, const [a, x] = …
    new RegExp(`\\b(?:const|let|var)\\s*[{[][^=;]*?(?<![\\w$.])(${n})(?![\\w$])[^=;]*?[}\\]]\\s*=`, 'd'),
    // Svelte: {#snippet x()}
    new RegExp(`\\{#snippet\\s+(${n})(?![\\w$])`, 'd'),
  ];
  let first: number | null = null;
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    const at = match?.indices?.[1]?.[0];
    if (at !== undefined && (first === null || at < first)) first = at;
  }
  return first;
}

/** Where `name` is exported (`default` for the default export), as an offset and the length to select; null if the text doesn't say. */
export function exportOf(text: string, name: string): { offset: number; length: number } | null {
  if (name === 'default') {
    const direct = /^[ \t]*(export\s+default)\b/dm.exec(text);
    if (direct) return { offset: direct.indices![1]![0], length: direct[1]!.length };
    const listed = /\bexport\s*\{[^}]*\bas\s+(default)\b[^}]*\}(?!\s*from)/d.exec(text);
    if (listed) return { offset: listed.indices![1]![0], length: 'default'.length };
    const common = /^[ \t]*(module\.exports)\s*=/dm.exec(text);
    return common ? { offset: common.indices![1]![0], length: common[1]!.length } : null;
  }
  if (!isName(name)) return null;
  const n = escape(name);
  const declared = [
    new RegExp(`^[ \\t]*export\\s+(?:declare\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${n})(?![\\w$])`, 'dm'),
    new RegExp(`^[ \\t]*export\\s+(?:declare\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+(${n})(?![\\w$])`, 'dm'),
    new RegExp(`^[ \\t]*export\\s+(?:declare\\s+)?(?:const\\s+enum|const|let|var|interface|type|enum|namespace|module)\\s+(${n})(?![\\w$])`, 'dm'),
    new RegExp(`^[ \\t]*(?:module\\.)?exports\\.(${n})\\s*=`, 'dm'),
  ];
  for (const pattern of declared) {
    const match = pattern.exec(text);
    if (match) return { offset: match.indices![1]![0], length: name.length };
  }
  // export { a, x } or export { y as x }: where the local one is declared, else the list itself.
  for (const list of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/dg)) {
    for (const item of list[1]!.matchAll(new RegExp(`(${NAME})(?:\\s+as\\s+(${NAME}))?`, 'dg'))) {
      if ((item[2] ?? item[1]) !== name) continue;
      const local = declarationOf(text, item[1]!);
      if (local !== null) return { offset: local, length: item[1]!.length };
      return { offset: list.indices![1]![0] + item.indices![item[2] !== undefined ? 2 : 1]![0], length: name.length };
    }
  }
  return null;
}

/** Where else `name` may come from: `export { a as name } from 'x'`, `export * as name from 'x'` (the module), `export * from 'x'`. */
export function reexportsOf(text: string, name: string): { specifier: string; name: string | null }[] {
  const exact: { specifier: string; name: string | null }[] = [];
  const maybe: { specifier: string; name: string | null }[] = [];
  for (const match of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g)) {
    for (const item of match[1]!.matchAll(new RegExp(`(${NAME})(?:\\s+as\\s+(${NAME}))?`, 'g'))) {
      if ((item[2] ?? item[1]) === name) exact.push({ specifier: match[3]!, name: item[1]! });
    }
  }
  for (const match of text.matchAll(/\bexport\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s*(['"])([^'"\n]+)\2/g)) {
    if (match[1] === name) exact.push({ specifier: match[3]!, name: null });
  }
  for (const match of text.matchAll(/\bexport\s+\*\s+from\s*(['"])([^'"\n]+)\1/g)) maybe.push({ specifier: match[2]!, name });
  return [...exact, ...maybe];
}

/** The identifier at `offset` (or just before it), with where it is. */
export function nameAt(text: string, offset: number): { text: string; start: number; end: number } | null {
  const isChar = (char: string | undefined) => char !== undefined && /[\w$]/.test(char);
  let start = offset;
  while (start > 0 && isChar(text[start - 1])) start--;
  let end = offset;
  while (end < text.length && isChar(text[end])) end++;
  const word = text.slice(start, end);
  return isName(word) ? { text: word, start, end } : null;
}

/** What a ⌘-click at a place goes to. `start`/`end`: what to underline. */
export type NavTarget =
  /** The module an import names. */
  | { kind: 'module'; specifier: string; start: number; end: number }
  /** A name imported from a module, as the module exports it ('default' for its default export). */
  | { kind: 'import'; specifier: string; name: string; start: number; end: number }
  /** A name declared in this file: where (`at`, `length`). */
  | { kind: 'local'; at: number; length: number; start: number; end: number };

/**
 * What is under the cursor: an import's path, a name the file imports (where it is imported, or used),
 * a member of a namespace import (`ns.name`), or a name declared in the file. Null for anything else,
 * such as another object's member, which only types could tell. In Svelte, `$store` is its store.
 */
export function targetAt(text: string, offset: number): NavTarget | null {
  const imports = importsOf(text);
  const path = imports.find((ref) => offset >= ref.start && offset <= ref.end);
  if (path) return { kind: 'module', specifier: path.specifier, start: path.start, end: path.end };
  const word = nameAt(text, offset);
  if (!word) return null;
  const bound = (local: string) => {
    for (const ref of imports) {
      const binding = ref.bindings.find((candidate) => candidate.local === local);
      if (binding) return { ref, binding };
    }
    return null;
  };
  const owner = /([A-Za-z_$][\w$]*)\s*(\?\.|\.)\s*$/.exec(text.slice(Math.max(0, word.start - 200), word.start));
  if (owner) {
    const namespace = bound(owner[1]!);
    if (namespace?.binding.imported === '*') return { kind: 'import', specifier: namespace.ref.specifier, name: word.text, start: word.start, end: word.end };
    return null;
  }
  const names = word.text.length > 1 && word.text.startsWith('$') ? [word.text, word.text.slice(1)] : [word.text];
  for (const name of names) {
    const found = bound(name);
    if (found) {
      const { ref, binding } = found;
      return binding.imported === '*'
        ? { kind: 'module', specifier: ref.specifier, start: word.start, end: word.end }
        : { kind: 'import', specifier: ref.specifier, name: binding.imported, start: word.start, end: word.end };
    }
    const declared = declarationOf(text, name);
    if (declared !== null && declared !== word.start + (word.text.length - name.length)) {
      return { kind: 'local', at: declared, length: name.length, start: word.start, end: word.end };
    }
  }
  return null;
}

/** A text offset as a 1-based line and column. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}
