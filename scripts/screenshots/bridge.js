// A stand-in for the preload bridge with a made-up project, so the built page renders in a plain browser for
// the README's screenshots (see shoot.mjs). Nothing here is real: the people, repositories and code are invented.
(() => {
  const now = Date.now();
  const M = 60_000;
  const H = 60 * M;
  const D = 24 * H;
  const home = '/Users/demo';
  const dir = `${home}/code/atlas`;
  const at = (name) => `${dir}/${name}`;
  const people = {
    deniz: ['Deniz Kaya', 'deniz@atlas.example'],
    mert: ['Mert Aydın', 'mert@atlas.example'],
    ece: ['Ece Demir', 'ece@atlas.example'],
    you: ['Demo User', 'demo@atlas.example'],
  };

  // ── Files: as committed (HEAD) and as they are now ────────────────────────────────────────────────
  const FORMAT_HEAD = `// Formatting helpers shared by the storefront.

export function money(amount: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount);
}

export function percent(value: number): string {
  return \`\${Math.round(value * 100)}%\`;
}
`;
  const FORMAT_NOW = `// Formatting helpers shared by the storefront.

export function money(amount: number, currency = 'EUR'): string {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount);
}

/** The price after a discount, never below zero. */
export function discounted(amount: number, off: number): number {
  return Math.max(0, amount - amount * off);
}

export function percent(value: number): string {
  return \`\${Math.round(value * 100)}%\`;
}
`;
  const TAG_HEAD = `<script lang="ts">
  import { money } from '$lib/format';

  export let amount: number;
  export let currency = 'EUR';
</script>

<span class="price">{money(amount, currency)}</span>

<style>
  .price {
    font-weight: 600;
  }
</style>
`;
  const TAG_NOW = `<script lang="ts">
  import { discounted, money, percent } from '$lib/format';

  export let amount: number;
  export let currency = 'EUR';
  export let off = 0;

  $: final = discounted(amount, off);
</script>

<span class="price" class:sale={off > 0}>
  {#if off > 0}
    <s>{money(amount, currency)}</s>
    {money(final, currency)} <em>-{percent(off)}</em>
  {:else}
    {money(amount, currency)}
  {/if}
</span>

<style>
  .price {
    font-weight: 600;
  }
  .sale em {
    color: #e06c75;
  }
</style>
`;
  const TAG_TEST = `import { render } from '@testing-library/svelte';
import { expect, it } from 'vitest';
import PriceTag from './PriceTag.svelte';

it('shows the old price struck through on sale', () => {
  const { container } = render(PriceTag, { amount: 40, off: 0.25 });
  expect(container.querySelector('s')?.textContent).toBe('€40.00');
});
`;
  const PAGE = `<script lang="ts">
  import PriceTag from '$lib/components/PriceTag.svelte';
  import { cart } from '$lib/stores/cart';
  import type { PageData } from './$types';

  export let data: PageData;
</script>

<h1>{data.product.name}</h1>
<PriceTag amount={data.product.price} off={data.product.discount} />
<button on:click={() => cart.add(data.product)}>Add to cart</button>
`;
  const CART = `import { writable } from 'svelte/store';
import type { Product } from '$lib/types';

function createCart() {
  const { subscribe, update } = writable<Product[]>([]);
  return {
    subscribe,
    add: (product: Product) => update((items) => [...items, product]),
    clear: () => update(() => []),
  };
}

export const cart = createCart();
`;
  const RATE = `import type { FastifyInstance } from 'fastify';

/** Logins allowed per address in a window. */
export const LOGIN_LIMIT = 5;

export async function rateLimits(app: FastifyInstance) {
  await app.register(import('@fastify/rate-limit'), {
    max: LOGIN_LIMIT,
    timeWindow: '1 minute',
  });
}
`;
  const ORDERS = `export interface Order {
  id: string;
  /** The total in cents, so it never drifts. */
  totalCents: number;
}

export function orderTotal(lines: { priceCents: number; quantity: number }[]): number {
  return lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0);
}
`;
  const QUEUE = `import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'sync-queue';

/** Changes made offline, sent once the phone is back online. */
export async function enqueue(change: unknown) {
  const queued = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
  await AsyncStorage.setItem(KEY, JSON.stringify([...queued, change]));
}
`;

  const FILES = {
    'atlas-web': {
      'src/lib/format.ts': [FORMAT_HEAD, FORMAT_NOW],
      'src/lib/components/PriceTag.svelte': [TAG_HEAD, TAG_NOW],
      'src/lib/components/PriceTag.test.ts': [null, TAG_TEST],
      'src/lib/stores/cart.ts': CART,
      'src/lib/types.ts': 'export interface Product {\n  id: string;\n  name: string;\n  price: number;\n  discount: number;\n}\n',
      'src/routes/+layout.svelte': '<slot />\n',
      'src/routes/products/[id]/+page.svelte': PAGE,
      'src/routes/products/[id]/+page.ts': "export const load = async ({ params, fetch }) => ({ product: await (await fetch(`/api/products/${params.id}`)).json() });\n",
      'src/app.css': ':root {\n  --price: #d97757;\n}\n',
      'svelte.config.js': "import adapter from '@sveltejs/adapter-auto';\n\nexport default { kit: { adapter: adapter() } };\n",
      'package.json': '{\n  "name": "atlas-web",\n  "private": true\n}\n',
      'README.md': '# atlas-web\n\nThe storefront.\n',
    },
    'atlas-api': {
      'src/routes/auth.ts': "import { rateLimits } from '../plugins/rateLimits';\n",
      'src/plugins/rateLimits.ts': RATE,
      'src/orders/total.ts': ORDERS,
      'src/server.ts': "import Fastify from 'fastify';\n\nconst app = Fastify();\nawait app.listen({ port: 4000 });\n",
      'package.json': '{\n  "name": "atlas-api"\n}\n',
    },
    'atlas-admin': {
      'src/pages/Orders.tsx': "export function Orders() {\n  return <OrdersTable />;\n}\n",
      'src/components/OrdersTable.tsx': 'export function OrdersTable() {\n  return <table />;\n}\n',
      'package.json': '{\n  "name": "atlas-admin"\n}\n',
    },
    'atlas-mobile': {
      'app/sync/queue.ts': [QUEUE.replace("'sync-queue'", "'queue'"), QUEUE],
      'app/screens/Cart.tsx': 'export function Cart() {\n  return null;\n}\n',
      'app.json': '{\n  "expo": { "name": "Atlas" }\n}\n',
    },
    'atlas-docs': {
      'pricing.md': "# Pricing\n\nPrices are shown in the shopper's currency.\n",
      'README.md': '# atlas-docs\n',
    },
  };
  const IGNORED = {
    'atlas-web': ['node_modules', '.svelte-kit', 'build'],
    'atlas-api': ['node_modules', 'dist'],
    'atlas-admin': ['node_modules', 'dist'],
    'atlas-mobile': ['node_modules', '.expo'],
    'atlas-docs': [],
  };
  const textOf = (repo, path, version) => {
    const file = FILES[repo]?.[path];
    if (file === undefined) return null;
    return Array.isArray(file) ? file[version === 'head' ? 0 : 1] : file;
  };
  const repoName = (repoPath) => repoPath.slice(repoPath.lastIndexOf('/') + 1);

  // ── Diffs: a line diff with three lines of context ──────────────────────────────────────────────────
  function makeDiff(before, after) {
    const a = before === null ? [] : before.replace(/\n$/, '').split('\n');
    const b = after === null ? [] : after.replace(/\n$/, '').split('\n');
    const n = a.length;
    const m = b.length;
    const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) ops.push({ kind: 'context', oldNo: ++i, newNo: ++j, text: a[i - 1] });
      else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) ops.push({ kind: 'add', newNo: ++j, text: b[j - 1] });
      else ops.push({ kind: 'del', oldNo: ++i, text: a[i - 1] });
    }
    const hunks = [];
    let current = null;
    ops.forEach((op, index) => {
      const near = ops.slice(Math.max(0, index - 3), index + 4).some((other) => other.kind !== 'context');
      if (!near) {
        current = null;
        return;
      }
      if (!current) {
        current = { lines: [] };
        hunks.push(current);
      }
      current.lines.push(op);
    });
    for (const hunk of hunks) {
      const first = hunk.lines[0];
      const oldStart = first.oldNo ?? hunk.lines.find((line) => line.oldNo)?.oldNo ?? 0;
      const newStart = first.newNo ?? hunk.lines.find((line) => line.newNo)?.newNo ?? 0;
      const oldCount = hunk.lines.filter((line) => line.kind !== 'add').length;
      const newCount = hunk.lines.filter((line) => line.kind !== 'del').length;
      hunk.header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`;
    }
    return { hunks, added: ops.filter((op) => op.kind === 'add').length, removed: ops.filter((op) => op.kind === 'del').length, binary: false };
  }

  // ── Repositories ─────────────────────────────────────────────────────────────────────────────────
  const change = (path, x, y, kind = 'changed') => ({ path, origPath: null, x, y, kind });
  const status = (head, over = {}) => ({ head, headOid: 'a'.repeat(40), detached: false, unborn: false, upstream: `origin/${head}`, ahead: 0, behind: 0, stashes: 0, files: [], ...over });
  const repo = (name, st, over = {}) => ({ name, path: at(name), status: st, error: null, busy: null, claude: 0, hasRemote: true, ...over });
  const repos = [
    repo('atlas-web', status('feat/price-tags', {
      ahead: 1,
      stashes: 2,
      files: [change('src/lib/format.ts', 'M', '.'), change('src/lib/components/PriceTag.svelte', '.', 'M'), change('src/lib/components/PriceTag.test.ts', '?', '?', 'untracked')],
    }), { claude: 1 }),
    repo('atlas-api', status('main', { behind: 3 })),
    repo('atlas-admin', status('main')),
    repo('atlas-mobile', status('feat/offline-mode', { ahead: 2, files: [change('app/sync/queue.ts', '.', 'M')] })),
    repo('atlas-docs', status('docs/pricing', { upstream: null, ahead: null, behind: null })),
  ];
  const workspace = { dir, repos, ignored: 0, rootSessions: 0, refreshedAt: now };

  // ── Commits ──────────────────────────────────────────────────────────────────────────────────────
  let serial = 0;
  const COMMITS = {};
  const commit = (repoNameValue, subject, who, ago, over = {}) => {
    serial++;
    const oid = (serial.toString(16) + 'c0ffee42').padEnd(40, '7');
    const [authorName, authorEmail] = people[who];
    const summary = { oid, short: oid.slice(0, 7), subject, authorName, authorEmail, date: now - ago, parents: 1, tags: [], ...over };
    COMMITS[oid] = { repo: repoNameValue, summary, body: over.body ?? '', files: over.files ?? [] };
    return summary;
  };
  const fileChange = (path, before, after, letter = 'M') => ({ path, origPath: null, letter, diff: makeDiff(before, after) });

  const incomingApi = [
    commit('atlas-api', 'Merge pull request #212 from mert/rate-limits', 'mert', 18 * M, {
      parents: 2,
      body: 'Rate-limit the login endpoint and keep order totals in cents.',
      files: [fileChange('src/plugins/rateLimits.ts', null, RATE, 'A'), fileChange('src/orders/total.ts', ORDERS.replace('totalCents', 'total').replace(' * line.quantity', ' * line.quantity / 100'), ORDERS)],
    }),
    commit('atlas-api', 'feat(auth): rate-limit the login endpoint', 'mert', 3 * H, { files: [fileChange('src/plugins/rateLimits.ts', null, RATE, 'A')] }),
    commit('atlas-api', 'fix(orders): keep the order total in cents', 'ece', 5 * H, {
      files: [fileChange('src/orders/total.ts', ORDERS.replace('totalCents', 'total').replace(' * line.quantity', ' * line.quantity / 100'), ORDERS)],
    }),
  ];
  const unpushedWeb = [commit('atlas-web', 'test(pricing): cover the currency formats', 'you', 40 * M, { files: [fileChange('src/lib/format.test.ts', null, "it('formats euros', () => {});\n", 'A')] })];
  const unpushedMobile = [
    commit('atlas-mobile', 'feat(sync): queue changes made offline', 'you', 2 * H, { files: [fileChange('app/sync/queue.ts', null, QUEUE, 'A')] }),
    commit('atlas-mobile', 'feat(cart): show the offline badge', 'you', 2.5 * H),
  ];
  const LOGS = {
    'atlas-web': [
      ...unpushedWeb,
      commit('atlas-web', 'feat(pricing): show prices in the shopper’s currency', 'deniz', 2 * D, {
        body: 'Product pages read the currency from the shopper’s locale.',
        files: [fileChange('src/lib/format.ts', FORMAT_HEAD.replace(", currency = 'EUR'", '').replace('{ style: \'currency\', currency }', "{ style: 'currency', currency: 'EUR' }"), FORMAT_HEAD)],
      }),
      commit('atlas-web', '1.14.0', 'deniz', 2 * D + 2 * H, { tags: ['v1.14.0'] }),
      commit('atlas-web', 'fix(cart): keep the cart after a reload', 'ece', 3 * D),
      commit('atlas-web', 'feat(products): product page with gallery', 'deniz', 5 * D),
    ],
    'atlas-api': [
      commit('atlas-api', '2.4.0', 'mert', 1 * D, { tags: ['v2.4.0'] }),
      commit('atlas-api', 'feat(products): search by name and tag', 'mert', 1 * D + 3 * H),
      commit('atlas-api', 'fix(auth): refresh tokens a minute early', 'ece', 4 * D),
    ],
    'atlas-admin': [
      commit('atlas-admin', 'feat(orders): filter the orders table by status', 'ece', 30 * M),
      commit('atlas-admin', 'Merge pull request #48 from ece/orders-export', 'ece', 1 * D, { parents: 2 }),
      commit('atlas-admin', 'feat(orders): export orders as CSV', 'ece', 1 * D + 2 * H),
    ],
    'atlas-mobile': [...unpushedMobile, commit('atlas-mobile', 'fix(cart): round prices like the web', 'deniz', 6 * H)],
    'atlas-docs': [commit('atlas-docs', 'docs(pricing): how discounts show', 'you', 50 * M)],
  };
  const STASHES = [
    { oid: 'd'.repeat(40), index: 0, subject: 'WIP on feat/price-tags: 3c0ffee feat(pricing): sale badge', message: null, branch: 'feat/price-tags', baseSubject: 'feat(pricing): sale badge', date: now - 1 * D, untracked: false },
    { oid: 'e'.repeat(40), index: 1, subject: 'On main: try a lighter price font', message: 'try a lighter price font', branch: 'main', baseSubject: null, date: now - 6 * D, untracked: false },
  ];
  const blameCommit = LOGS['atlas-web'][1];

  // ── Projects ─────────────────────────────────────────────────────────────────────────────────────
  const project = (id, name, color, opened, repoCount, links = [], over = {}) => ({
    id,
    dir: `${home}/code/${id}`,
    name,
    logo: { kind: 'letter', color },
    links,
    openedAt: now - opened,
    repoCount,
    repos: { order: [], ignored: [] },
    snippets: [],
    logoUrl: null,
    exists: true,
    open: false,
    ...over,
  });
  const snippets = [
    { id: 's1', name: 'Install everything', group: '', where: '', command: 'for repo in atlas-*; do (cd "$repo" && npm install); done', ask: false },
    { id: 's2', name: 'Web: dev server', group: 'Dev', where: 'atlas-web', command: 'npm run dev', ask: false },
    { id: 's3', name: 'API: dev server', group: 'Dev', where: 'atlas-api', command: 'npm run dev', ask: false },
    { id: 's4', name: 'Mobile: start Expo', group: 'Dev', where: 'atlas-mobile', command: 'npx expo start', ask: false },
    { id: 's5', name: 'Migrate', group: 'Database', where: 'atlas-api', command: 'npx prisma migrate dev', ask: false },
    { id: 's6', name: 'Seed demo data', group: 'Database', where: 'atlas-api', command: 'npm run db:seed', ask: false },
    { id: 's7', name: 'Deploy docs', group: 'Release', where: 'atlas-docs', command: 'npm run build && npx wrangler pages deploy dist', ask: true },
  ];
  const projects = [
    project('atlas', 'Atlas', 'purple', 0, 5, [{ url: 'https://atlas.example/', label: '' }, { url: 'https://admin.atlas.example/', label: 'Admin' }], { dir, snippets, open: true }),
    project('lumen', 'Lumen', 'orange', 1 * D, 3, [{ url: 'https://lumen.example/', label: '' }]),
    project('harbor', 'Harbor', 'blue', 3 * D, 2, [{ url: 'https://harbor.example/', label: '' }]),
    project('fieldnotes', 'Field Notes', 'green', 8 * D, 1),
    project('kite', 'Kite', 'cyan', 20 * D, 4, [{ url: 'https://kite.example/', label: '' }]),
    project('quarry', 'Quarry', 'gray', 45 * D, 2),
  ];

  // ── Claude summaries (edi writes them in Turkish; a commit message follows the repository) ─────────
  const SUMMARIES = {
    incoming: { about: '3 commits', text: "- **Giriş sınırı:** Giriş uç noktası artık adres başına dakikada 5 denemeyle sınırlı (`LOGIN_LIMIT`).\n- **Sipariş toplamı:** Toplamlar artık kuruş olarak tutuluyor; yuvarlama farkları kalmıyor.\n- Mert'in #212 numaralı PR'ı bu ikisini `main`'e birleştiriyor; çektikten sonra çalıştırman gereken bir migrasyon yok." },
    changes: { about: '3 files, 31 lines', text: '- **İndirim:** `PriceTag` indirimli fiyatı gösteriyor; eski fiyatın üstü çiziliyor ve indirim oranı yanında yazıyor.\n- `format.ts`’e sıfırın altına düşmeyen `discounted` yardımcısı eklendi.\n- Yeni bir test, indirimde eski fiyatın üstünün çizildiğini kontrol ediyor.' },
    message: { about: '3 files, 31 lines', text: 'feat(pricing): show discounted prices\n\nPriceTag strikes through the old price\nand shows the discount beside the new one.\nformat.ts gets a discounted() helper.' },
    unpushed: { about: '1 commit', text: '- **Testler:** Para birimi biçimleri için testler eklendi; euro ve dolar biçimleri kontrol ediliyor.' },
    stash: { about: '1 file', text: 'İndirim rozeti denemesi: rozet fiyatın üstünde, renk henüz son hâlinde değil' },
    commit: { about: '2 commits, 2 files', text: 'Bu birleştirme, Mert’in giriş sınırını ve Ece’nin sipariş toplamı düzeltmesini `main`’e getiriyor. Giriş uç noktası artık adres başına dakikada beş denemeyle sınırlı; sipariş toplamları kuruş olarak tutuluyor, böylece yuvarlama farkı birikmiyor.\n\n**Dikkat:** `orderTotal` artık kuruş döndürüyor; onu doğrudan gösteren bir ekran varsa 100’e bölmesi gerekir.' },
    day: { about: '5 commits in 4 repositories', text: '- **atlas-web:** Para birimi biçimleri için testler eklendi, henüz gönderilmedi.\n- **atlas-api:** Giriş uç noktasına sınır geldi; sipariş toplamları kuruşa geçti (Mert’in #212 PR’ı).\n- **atlas-admin:** Siparişler tablosu duruma göre süzülebiliyor.\n- **atlas-docs:** İndirimlerin nasıl göründüğü yazıldı.' },
  };

  // ── Go to: where ⌘-click on an import goes ───────────────────────────────────────────────────────
  const DEFINITIONS = {
    '$lib/format|discounted': { path: 'src/lib/format.ts', line: 8, column: 17, length: 10 },
    '$lib/format|money': { path: 'src/lib/format.ts', line: 3, column: 17, length: 5 },
    '$lib/format|percent': { path: 'src/lib/format.ts', line: 12, column: 17, length: 7 },
    '$lib/format|null': { path: 'src/lib/format.ts', line: 1, column: 1, length: 0 },
    '$lib/components/PriceTag.svelte|default': { path: 'src/lib/components/PriceTag.svelte', line: 1, column: 1, length: 0 },
    '$lib/stores/cart|cart': { path: 'src/lib/stores/cart.ts', line: 13, column: 14, length: 4 },
  };

  // ── The bridge ───────────────────────────────────────────────────────────────────────────────────
  const handlers = {};
  let ptyId = 0;
  // What a scene asks for before the page loads: the Projects screen (`closed`), panel widths, the diff layout.
  const demo = { handlers, summaryDelay: 700, terminals: [], ...(window.__demoFlags ?? {}) };
  window.__demo = demo;
  demo.emit = (channel, ...args) => handlers[channel]?.(...args);

  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const files = (repoPath) => Object.keys(FILES[repoName(repoPath)] ?? {});
  const bridge = {
    getState: async () => ({
      home,
      workspace: demo.closed ? { dir: null, repos: [], ignored: 0, rootSessions: 0, refreshedAt: now } : workspace,
      projects: demo.closed ? projects.map((p) => ({ ...p, open: false })) : projects,
      draft: null,
      layout: { left: demo.left ?? 470, right: demo.right ?? 440, diffMode: demo.diffMode ?? 'split', historyLayout: 'timeline', terminals: 'left' },
    }),
    on: (channel, handler) => {
      handlers[channel] = handler;
      return () => undefined;
    },
    claudeUsage: async () => ({ fiveHour: { percent: 34, resetsAt: now + 2 * H + 10 * M }, week: { percent: 41, resetsAt: now + 3 * D + 4 * H }, updatedAt: now - 2 * M }),
    setLayout: () => undefined,
    setUnsaved: () => undefined,
    stopSearch: () => undefined,
    cancelSummary: () => undefined,
    pty: {
      create: async (opts) => {
        const id = ++ptyId;
        demo.terminals.push({ id, ...opts });
        return { id, title: 'zsh' };
      },
      write: () => undefined,
      resize: () => undefined,
      close: () => undefined,
    },
    incoming: async (repoPath) => ({ ok: true, commits: repoName(repoPath) === 'atlas-api' ? incomingApi : [] }),
    unpushed: async (repoPath) => ({ ok: true, commits: repoName(repoPath) === 'atlas-web' ? unpushedWeb : repoName(repoPath) === 'atlas-mobile' ? unpushedMobile : [], canUndo: true }),
    stashes: async (repoPath) => ({ ok: true, stashes: repoName(repoPath) === 'atlas-web' ? STASHES : [] }),
    stash: async (_repoPath, oid) => {
      const entry = STASHES.find((stash) => stash.oid === oid) ?? STASHES[0];
      const file = fileChange('src/lib/components/PriceTag.svelte', TAG_HEAD, TAG_HEAD.replace('<span class="price">', '<span class="price">\n  <b class="badge">Sale</b>'));
      return { ok: true, stash: { entry, short: entry.oid.slice(0, 7), files: [file], added: file.diff.added, removed: file.diff.removed, tooLarge: false } };
    },
    branches: async () => ({ ok: true, current: 'feat/price-tags', branches: [{ name: 'feat/price-tags', ahead: 1, behind: 0, updatedAt: now - 40 * M }, { name: 'main', ahead: 0, behind: 0, updatedAt: now - 2 * D }, { name: 'feat/gallery-zoom', ahead: 3, behind: 1, updatedAt: now - 4 * D }] }),
    diff: async (repoPath, path) => {
      const name = repoName(repoPath);
      const st = repos.find((r) => r.name === name)?.status;
      const file = st?.files.find((f) => f.path === path);
      if (!file) return { ok: false, error: 'File is not in the list of changes' };
      return { ok: true, diff: makeDiff(textOf(name, path, 'head'), textOf(name, path, 'now')), file };
    },
    readFile: async (repoPath, path) => {
      const text = textOf(repoName(repoPath), path, 'now');
      if (text !== null) return { ok: true, kind: 'text', text, size: text.length };
      if (path.endsWith('index.d.ts')) return { ok: true, kind: 'text', text: 'export {};\n', size: 11 };
      return { ok: false, error: 'File not found' };
    },
    headText: async (repoPath, path) => ({ ok: true, text: textOf(repoName(repoPath), path, 'head') }),
    blame: async (repoPath, path, text) => {
      const head = (textOf(repoName(repoPath), path, 'head') ?? '').split('\n');
      const lines = text.split('\n').map((line) => (head.includes(line) ? blameCommit.oid : null));
      return { ok: true, lines, commits: { [blameCommit.oid]: { authorName: blameCommit.authorName, authorEmail: blameCommit.authorEmail, date: blameCommit.date, summary: blameCommit.subject } } };
    },
    mediaSize: async () => null,
    listFiles: async (repoPath) => ({ ok: true, files: files(repoPath).sort(), ignored: IGNORED[repoName(repoPath)] ?? [], dirs: [] }),
    listDir: async () => ({ ok: true, entries: [], more: 0 }),
    searchText: async (repoPath, query) => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      let source = query.regex ? query.pattern : escape(query.pattern);
      if (query.wholeWord) source = `\\b(?:${source})\\b`;
      const pattern = new RegExp(source, query.matchCase ? 'g' : 'gi');
      const found = [];
      let count = 0;
      for (const path of files(repoPath)) {
        const text = textOf(repoName(repoPath), path, 'now');
        if (text === null) continue;
        const lines = [];
        text.split('\n').forEach((line, index) => {
          const ranges = [];
          pattern.lastIndex = 0;
          let match;
          while ((match = pattern.exec(line))) {
            if (!match[0]) {
              pattern.lastIndex++;
              continue;
            }
            ranges.push([match.index, match.index + match[0].length]);
          }
          if (ranges.length > 0) {
            lines.push({ line: index + 1, text: line, from: 0, cut: false, ranges, count: ranges.length });
            count += ranges.length;
          }
        });
        if (lines.length > 0) found.push({ path, stamp: 'f'.repeat(40), lines });
      }
      return { ok: true, files: found, count, truncated: false };
    },
    log: async (repoPath) => {
      const commits = LOGS[repoName(repoPath)] ?? [];
      const unpushed = repoName(repoPath) === 'atlas-web' ? unpushedWeb.map((c) => c.oid) : repoName(repoPath) === 'atlas-mobile' ? unpushedMobile.map((c) => c.oid) : [];
      return { ok: true, commits, hasMore: false, unpushed, upstream: repoName(repoPath) === 'atlas-docs' ? null : 'origin/main', userEmail: people.you[1] };
    },
    commit: async (_repoPath, oid) => {
      const found = COMMITS[oid];
      if (!found) return { ok: false, error: 'Commit not found' };
      const { summary, body, files: changed } = found;
      const added = changed.reduce((sum, file) => sum + file.diff.added, 0);
      const removed = changed.reduce((sum, file) => sum + file.diff.removed, 0);
      return { ok: true, webUrl: `https://github.com/atlas-demo/${found.repo}/commit/${oid}`, commit: { ...summary, tooLarge: false, body, files: changed, added, removed } };
    },
    fileHistory: async () => {
      const entries = [LOGS['atlas-web'][1], LOGS['atlas-web'][3], LOGS['atlas-web'][4]].map((c, index) => ({ commit: c, path: 'src/lib/format.ts', origPath: null, added: 6 - index, removed: index, binary: false }));
      return { ok: true, entries, hasMore: false };
    },
    fileChange: async () => ({ ok: true, diff: makeDiff(FORMAT_HEAD.replace(", currency = 'EUR'", ''), FORMAT_HEAD) }),
    summarize: async (_id, request) => {
      await new Promise((resolve) => setTimeout(resolve, demo.summaryDelay));
      return { ok: true, at: Date.now(), ...SUMMARIES[request.kind] };
    },
    findDefinition: async (_repoPath, _from, query) => {
      const found = DEFINITIONS[`${query.specifier}|${query.name}`];
      return found ? { ok: true, exact: true, ...found } : { ok: false, error: 'Not found' };
    },
    openUrl: async () => ({ ok: true }),
  };
  window.edi = new Proxy(bridge, { get: (target, key) => (key in target ? target[key] : async () => ({ ok: false, error: 'Not in the demo' })) });
})();
