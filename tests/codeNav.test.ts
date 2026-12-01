import { describe, expect, it } from 'vitest';
import { declarationOf, exportOf, importsOf, lineColumn, nameAt, reexportsOf, targetAt } from '../src/shared/codeNav.js';

/** The offset of the `n`th (0-based) occurrence of `part` in `text`, plus `into` characters. */
const at = (text: string, part: string, into = 0, n = 0) => {
  let index = -1;
  for (let i = 0; i <= n; i++) index = text.indexOf(part, index + 1);
  if (index === -1) throw new Error(`no ${part}`);
  return index + into;
};

const SOURCE = `<script lang="ts">
  import Counter from './Counter.svelte';
  import { onMount, tick as nextTick } from 'svelte';
  import * as api from '$lib/api';
  import type { User } from '@/types';
  import { count } from './stores';
  import './app.css';
  const lazy = () => import('./Lazy.svelte');
  const legacy = require('../legacy.cjs');
  export { helper } from './helpers';
  export * from './more';

  function greet(user: User) {
    return api.hello(user.name);
  }
  const { a, b } = split();
  onMount(() => nextTick());
</script>

<Counter on:click={() => greet(me)} />
{$count}
{#snippet row(item)}{item}{/snippet}
{@render row(1)}`;

describe('importsOf', () => {
  it('finds every module the text names, with where each specifier is written', () => {
    const refs = importsOf(SOURCE);
    expect(refs.map((ref) => ref.specifier)).toEqual([
      './Counter.svelte',
      'svelte',
      '$lib/api',
      '@/types',
      './stores',
      './app.css',
      './Lazy.svelte',
      '../legacy.cjs',
      './helpers',
      './more',
    ]);
    for (const ref of refs) expect(SOURCE.slice(ref.start, ref.end)).toBe(ref.specifier);
  });

  it('the names each brings in: default, named, renamed, namespace and type imports', () => {
    const bindings = Object.fromEntries(importsOf(SOURCE).map((ref) => [ref.specifier, ref.bindings.map((b) => `${b.local}=${b.imported}`)]));
    expect(bindings['./Counter.svelte']).toEqual(['Counter=default']);
    expect(bindings.svelte).toEqual(['onMount=onMount', 'nextTick=tick']);
    expect(bindings['$lib/api']).toEqual(['api=*']);
    expect(bindings['@/types']).toEqual(['User=User']);
    expect(bindings['./app.css']).toEqual([]);
    const tick = importsOf(SOURCE).find((ref) => ref.specifier === 'svelte')!.bindings[1]!;
    expect(SOURCE.slice(tick.start, tick.end)).toBe('nextTick');
  });

  it('a default import beside named or namespace ones', () => {
    expect(importsOf("import React, { useState } from 'react';")[0]!.bindings.map((b) => `${b.local}=${b.imported}`)).toEqual(['React=default', 'useState=useState']);
    expect(importsOf("import def, * as all from 'x';")[0]!.bindings.map((b) => `${b.local}=${b.imported}`)).toEqual(['all=*', 'def=default']);
  });
});

describe('targetAt', () => {
  it('an import path goes to its module, underlined whole', () => {
    const target = targetAt(SOURCE, at(SOURCE, 'Counter.svelte', 3));
    expect(target).toEqual({ kind: 'module', specifier: './Counter.svelte', start: at(SOURCE, './Counter.svelte'), end: at(SOURCE, './Counter.svelte') + 16 });
  });

  it('an imported name, where it is imported or used, goes to its export; a renamed one by its exported name', () => {
    expect(targetAt(SOURCE, at(SOURCE, 'onMount', 2))).toMatchObject({ kind: 'import', specifier: 'svelte', name: 'onMount' });
    expect(targetAt(SOURCE, at(SOURCE, 'onMount', 2, 1))).toMatchObject({ kind: 'import', specifier: 'svelte', name: 'onMount' });
    expect(targetAt(SOURCE, at(SOURCE, 'nextTick', 1, 1))).toMatchObject({ kind: 'import', specifier: 'svelte', name: 'tick' });
    expect(targetAt(SOURCE, at(SOURCE, '<Counter', 3))).toMatchObject({ kind: 'import', specifier: './Counter.svelte', name: 'default' });
    expect(targetAt(SOURCE, at(SOURCE, 'User', 1, 1))).toMatchObject({ kind: 'import', specifier: '@/types', name: 'User' });
  });

  it("a namespace import's member goes to that export; the namespace to the module", () => {
    expect(targetAt(SOURCE, at(SOURCE, 'hello', 2))).toMatchObject({ kind: 'import', specifier: '$lib/api', name: 'hello' });
    expect(targetAt(SOURCE, at(SOURCE, 'api.hello', 1))).toMatchObject({ kind: 'module', specifier: '$lib/api' });
  });

  it("a Svelte store's $name goes to the store", () => {
    expect(targetAt(SOURCE, at(SOURCE, '$count', 2))).toMatchObject({ kind: 'import', specifier: './stores', name: 'count' });
  });

  it('a name declared in the file goes to its declaration, not from the declaration itself', () => {
    const greet = targetAt(SOURCE, at(SOURCE, 'greet(me)', 1));
    expect(greet).toMatchObject({ kind: 'local', at: at(SOURCE, 'greet(user'), length: 5 });
    expect(targetAt(SOURCE, at(SOURCE, 'greet(user', 1))).toBeNull();
    expect(targetAt(SOURCE, at(SOURCE, 'row(1)', 1))).toMatchObject({ kind: 'local', at: at(SOURCE, 'row(item'), length: 3 });
  });

  it("nothing for another object's member, a keyword or plain text", () => {
    expect(targetAt(SOURCE, at(SOURCE, 'user.name', 6))).toBeNull();
    expect(targetAt(SOURCE, at(SOURCE, 'return', 2))).toBeNull();
    expect(targetAt(SOURCE, at(SOURCE, '\n<Counter') - 1)).toBeNull();
  });
});

describe('declarations and exports', () => {
  it('declarationOf: functions, classes, types, variables and destructuring; the first one', () => {
    const text = 'type Id = string;\nclass Store {}\nconst { left, right } = pair;\nlet n = 1;\nfunction* steps() {}\nconst n2 = n;';
    expect(declarationOf(text, 'Id')).toBe(text.indexOf('Id'));
    expect(declarationOf(text, 'Store')).toBe(text.indexOf('Store'));
    expect(declarationOf(text, 'right')).toBe(text.indexOf('right'));
    expect(declarationOf(text, 'n')).toBe(text.indexOf('n = 1'));
    expect(declarationOf(text, 'steps')).toBe(text.indexOf('steps'));
    expect(declarationOf(text, 'missing')).toBeNull();
  });

  it('exportOf: declarations, export lists (at the local declaration), the default export and CommonJS', () => {
    const text = [
      'export async function load() {}',
      'export const enum Mode { A }',
      'export declare function onMount(fn: () => void): void;',
      'const inner = 1;',
      'export { inner as outer };',
      'export default class Page {}',
      'exports.legacy = 1;',
    ].join('\n');
    expect(exportOf(text, 'load')).toEqual({ offset: text.indexOf('load'), length: 4 });
    expect(exportOf(text, 'Mode')).toEqual({ offset: text.indexOf('Mode'), length: 4 });
    expect(exportOf(text, 'onMount')).toEqual({ offset: text.indexOf('onMount'), length: 7 });
    expect(exportOf(text, 'outer')).toEqual({ offset: text.indexOf('inner'), length: 5 });
    expect(exportOf(text, 'default')).toEqual({ offset: text.indexOf('export default'), length: 14 });
    expect(exportOf(text, 'legacy')).toEqual({ offset: text.indexOf('legacy'), length: 6 });
    expect(exportOf(text, 'nothing')).toBeNull();
    expect(exportOf('module.exports = {};', 'default')).toEqual({ offset: 0, length: 14 });
  });

  it('reexportsOf: named re-exports first, then export * modules', () => {
    const text = "export * from './a';\nexport { x as y, z } from './b';\nexport * as ns from './c';";
    expect(reexportsOf(text, 'y')).toEqual([
      { specifier: './b', name: 'x' },
      { specifier: './a', name: 'y' },
    ]);
    expect(reexportsOf(text, 'ns')).toEqual([
      { specifier: './c', name: null },
      { specifier: './a', name: 'ns' },
    ]);
  });

  it('nameAt and lineColumn', () => {
    expect(nameAt('a + fooBar()', 6)).toEqual({ text: 'fooBar', start: 4, end: 10 });
    expect(nameAt('a + 12', 5)).toBeNull();
    expect(lineColumn('one\ntwo\nthree', 9)).toEqual({ line: 3, column: 2 });
    expect(lineColumn('abc', 0)).toEqual({ line: 1, column: 1 });
  });
});
