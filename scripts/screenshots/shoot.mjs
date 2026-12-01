// The README's screenshots: the built page (`npx vite build`) in Chromium, with the made-up project of
// bridge.js. Writes docs/images/*.png, and *.gif when ffmpeg is installed (smaller with ImageMagick). Run with
// `npm run screenshots`.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const site = join(root, 'dist', 'renderer');
const out = join(root, 'docs', 'images');
const frames = join(root, 'dist', 'screenshot-frames');
const bridge = join(root, 'scripts', 'screenshots', 'bridge.js');
const only = process.argv.slice(2);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

function serve() {
  return new Promise((done) => {
    const server = createServer(async (request, response) => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const file = resolve(site, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(site)) return response.writeHead(403).end();
      let data;
      try {
        data = await readFile(file);
      } catch {
        return response.writeHead(404).end();
      }
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(data);
    });
    server.listen(0, '127.0.0.1', () => done(server));
  });
}

const ESC = '\x1b[';
const dim = (text) => `${ESC}2m${text}${ESC}0m`;
const color = (code, text) => `${ESC}${code}m${text}${ESC}0m`;
/** What the first terminal shows: the storefront's dev server, as `npm run dev` prints it. */
const DEV_SERVER = [
  `${color('36', '~/code/atlas/atlas-web')} on ${color('35', 'feat/price-tags')}`,
  `${color('32', '❯')} npm run dev`,
  '',
  dim('> atlas-web@0.1.0 dev'),
  dim('> vite dev'),
  '',
  '',
  `  ${color('1;32', 'VITE')} ${color('32', 'v6.0.3')}  ${dim('ready in')} ${color('1', '412')} ${dim('ms')}`,
  '',
  `  ${color('32', '➜')}  ${color('1', 'Local')}:   ${color('36', 'http://localhost:5173/')}`,
  `  ${color('32', '➜')}  ${dim('Network: use --host to expose')}`,
  `  ${color('32', '➜')}  ${dim('press h + enter to show help')}`,
  `${dim('12:41:07')} ${color('1;36', '[vite]')} ${color('32', 'hmr update')} ${dim('/src/lib/components/PriceTag.svelte')}`,
  `${dim('12:43:52')} ${color('1;36', '[vite]')} ${color('32', 'hmr update')} ${dim('/src/lib/format.ts')}`,
].join('\r\n');

async function open(browser, flags = {}, viewport = { width: 1440, height: 900 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  page.on('pageerror', (error) => console.warn('page error:', error.message));
  const mono = (await readdir(join(site, 'assets'))).find((name) => /ibm-plex-mono-latin-400-normal.*\.woff2$/.test(name));
  await page.addInitScript(
    ({ flags, mono }) => {
      window.__demoFlags = flags;
      // The terminals ask for SF Mono, which only a Mac has: IBM Plex Mono stands in for it here.
      if (mono) document.fonts.add(new FontFace('SF Mono', `url(/assets/${mono})`));
      // Without WebGL the terminals draw their text as page elements, which a screenshot catches.
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return type === 'webgl2' || type === 'webgl' ? null : getContext.call(this, type, ...rest);
      };
    },
    { flags, mono },
  );
  await page.addInitScript({ path: bridge });
  await page.goto(`${base}/index.html`);
  await page.waitForTimeout(400);
  return page;
}

/** The main window with two terminals: the dev server (shown) and a Claude Code session in atlas-web. */
async function terminals(page) {
  await page.waitForSelector('.tabbar');
  await page.getByTestId('new-claude').click();
  await page.getByTestId('place-item').filter({ hasText: 'atlas-web' }).click();
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.__demo.emit('tabs', [
      { id: 1, title: 'npm run dev', claude: false, busy: true },
      { id: 2, title: 'claude', claude: true, busy: false },
    ]);
    window.__demo.emit('servers', [{ tabId: 1, port: 5173, pid: 4242, cwd: '/Users/demo/code/atlas/atlas-web' }]);
  });
  await page.locator('.tab').first().click();
  await page.evaluate((text) => window.__demo.emit('pty:data', 1, text), DEV_SERVER);
  await page.waitForTimeout(300);
}

const repo = (page, name) => page.locator(`[data-testid="repo-row"][data-repo="${name}"]`);
async function expand(page, name) {
  const row = repo(page, name);
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.getByTestId('repo-toggle').click();
}
const fileRow = (page, path) => page.locator(`[data-testid="file-row"][data-path="${path}"]`).first();
async function rightTab(page, name) {
  await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await page.waitForTimeout(300);
}
async function region(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
}

/** A PNG's width and height, from its header. */
const sizeOf = (png) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
/** The Mac's window buttons: fill and edge. */
const LIGHTS = [
  ['#ff5f57', '#e0443e'],
  ['#febc2e', '#dea123'],
  ['#28c840', '#1aab29'],
];

let dresser;
/**
 * Rounds a screenshot's corners. A whole window also gets the Mac's window buttons, where the title bar leaves
 * room for them (`trafficLightPosition` in main.ts), and a window's shadow. Sizes are the screenshot's pixels,
 * twice the page's.
 */
async function dress(file, { window = false } = {}) {
  const png = await readFile(file);
  const { width, height } = sizeOf(png);
  const [top, side, bottom] = window ? [64, 96, 128] : [0, 0, 0];
  dresser ??= await browser.newPage();
  await dresser.setViewportSize({ width: width + 2 * side, height: height + top + bottom });
  const lights = window ? LIGHTS.map(([fill, edge], index) => `<i style="left:${28 + index * 40}px;background:${fill};box-shadow:inset 0 0 0 1px ${edge}"></i>`).join('') : '';
  await dresser.setContent(`<style>
    html, body { margin: 0; background: transparent; }
    .pad { width: max-content; padding: ${top}px ${side}px ${bottom}px; }
    .shot { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; border-radius: ${window ? 20 : 16}px; }
    .window { box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5), 0 30px 90px rgba(0, 0, 0, 0.4); }
    .window::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1); }
    img { display: block; }
    i { position: absolute; top: 26px; width: 24px; height: 24px; border-radius: 50%; }
  </style><div class="pad"><div class="shot${window ? ' window' : ''}"><img src="data:image/png;base64,${png.toString('base64')}">${lights}</div></div>`);
  await dresser.locator('.pad').screenshot({ path: file, omitBackground: true });
}

async function shot(page, name, clip, { window = false, keepPointer = false } = {}) {
  if (!keepPointer) await page.mouse.move(0, 0);
  const file = join(out, `${name}.png`);
  await page.screenshot({ path: file, clip });
  await dress(file, { window });
  console.log(`  ${name}.png`);
}

/** Frames of a GIF, each shown for its seconds; put together by ffmpeg at the end. */
const gifs = new Map();
async function frame(page, name, seconds, clip, keepPointer = false) {
  if (!keepPointer) await page.mouse.move(0, 0);
  const list = gifs.get(name) ?? [];
  const file = join(frames, `${name}-${list.length}.png`);
  await page.screenshot({ path: file, clip });
  await dress(file);
  list.push({ file, seconds });
  gifs.set(name, list);
}

/** ImageMagick's command, when it is installed: `magick` (7) or `convert` (6). */
function imageMagick() {
  for (const command of ['magick', 'convert']) {
    try {
      execFileSync(command, ['-version'], { stdio: 'ignore' });
      return command;
    } catch {
      // Not this one.
    }
  }
  return null;
}

async function makeGifs() {
  const magick = imageMagick();
  for (const [name, list] of gifs) {
    const concat = join(frames, `${name}.txt`);
    const lines = list.flatMap(({ file, seconds }) => [`file '${file}'`, `duration ${seconds}`]);
    // The concat demuxer shows the last frame for its duration only when the file is named again.
    lines.push(`file '${list.at(-1).file}'`);
    await writeFile(concat, lines.join('\n'));
    const gif = join(out, `${name}.gif`);
    try {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat, '-vf', 'scale=iw/1.5:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none', '-fps_mode', 'vfr', '-loop', '0', gif]);
    } catch (error) {
      console.warn(`  ${name}.gif skipped: ffmpeg is needed for GIFs (${error.message.split('\n')[0]})`);
      continue;
    }
    // With the rounded corners' transparency ffmpeg writes every frame whole; ImageMagick keeps only what changes.
    if (magick) execFileSync(magick, [gif, '-layers', 'RemoveDups', '-layers', 'Optimize', gif]);
    console.log(`  ${name}.gif`);
  }
}

const scenes = {
  // The main window: terminals, a change in the diff view, the Git tab.
  async hero(browser) {
    const page = await open(browser, { left: 520, right: 440 }, { width: 1600, height: 1000 });
    await terminals(page);
    await fileRow(page, 'src/lib/components/PriceTag.svelte').click();
    await page.waitForSelector('[data-kind="diff"] .diff-body');
    await page.waitForTimeout(800);
    await shot(page, 'hero', undefined, { window: true });
    await page.close();
  },

  async projects(browser) {
    const page = await open(browser, { closed: true });
    await page.waitForTimeout(400);
    await shot(page, 'projects', undefined, { window: true });
    await page.close();
  },

  // The Git tab: changes and the commit box, incoming commits and the main button, unpushed, stashes.
  async git(browser) {
    const page = await open(browser, {}, { width: 1440, height: 1100 });
    await expand(page, 'atlas-api');
    await page.getByTestId('commit-message').first().fill('feat(pricing): show the discounted price');
    const stashes = page.getByTestId('file-group-head').filter({ hasText: 'STASHES' });
    await stashes.click();
    await page.waitForTimeout(400);
    const panel = await region(page, 'section.git');
    const api = await region(page, '[data-testid="repo-row"][data-repo="atlas-api"]');
    await shot(page, 'git', { ...panel, height: api.y + api.height - panel.y });
    await page.close();
  },

  // Claude summaries: what a pull brings, then a commit message written from the changes.
  async summaries(browser) {
    const page = await open(browser, {}, { width: 1440, height: 1000 });
    await expand(page, 'atlas-api');
    for (const name of ['atlas-web']) {
      const row = repo(page, name);
      if ((await row.getAttribute('aria-expanded')) === 'true') await row.getByTestId('repo-toggle').click();
    }
    const panel = { ...(await region(page, 'section.git')), height: 560 };
    await frame(page, 'summaries', 1.4, panel);
    await page.evaluate(() => (window.__demo.summaryDelay = 60_000));
    await repo(page, 'atlas-api').getByTestId('summarize-incoming').click();
    await page.waitForTimeout(300);
    await frame(page, 'summaries', 1.4, panel);
    await repo(page, 'atlas-api').getByTestId('incoming-summary').getByRole('button', { name: 'Cancel' }).click();
    await page.evaluate(() => (window.__demo.summaryDelay = 50));
    await repo(page, 'atlas-api').getByTestId('summarize-incoming').click();
    await page.waitForTimeout(500);
    await frame(page, 'summaries', 3.5, panel);
    await page.close();
  },

  // The commit message, written by Claude Code from the changes.
  async message(browser) {
    const page = await open(browser);
    await page.evaluate(() => (window.__demo.summaryDelay = 50));
    await repo(page, 'atlas-web').getByTestId('write-message').click();
    await page.waitForTimeout(500);
    await repo(page, 'atlas-web').getByTestId('summarize-changes').click();
    await page.waitForTimeout(500);
    const panel = await region(page, 'section.git');
    await shot(page, 'summary-changes', { ...panel, height: 620 });
    await page.close();
  },

  // A change side by side, with syntax colors.
  async diff(browser) {
    const page = await open(browser, { left: 300, right: 340 });
    await fileRow(page, 'src/lib/components/PriceTag.svelte').click();
    await page.waitForSelector('[data-kind="diff"] .diff-body');
    await page.waitForTimeout(800);
    await shot(page, 'diff', { ...(await region(page, '.center')), height: 600 });
    await page.close();
  },

  // The editor: changed-line bars, who changed the cursor's line; then ⌘-click (Ctrl-click off a Mac) to a definition.
  async editor(browser) {
    const page = await open(browser, { left: 300, right: 340 });
    await fileRow(page, 'src/lib/components/PriceTag.svelte').click();
    await page.waitForSelector('[data-kind="diff"] [data-testid="view-header"]');
    await page.getByTestId('view-header').getByRole('button', { name: 'Open file' }).click();
    await page.waitForSelector('[data-kind="file"] .monaco-editor .view-lines');
    await page.waitForTimeout(1200);
    const lines = page.locator('[data-kind="file"] .view-lines .view-line');
    await lines.nth(3).click({ position: { x: 200, y: 8 } });
    await page.waitForTimeout(600);
    const center = await region(page, '.center');
    const token = page.locator('[data-kind="file"] .view-lines span span', { hasText: 'discounted' }).nth(1);
    const box = await token.boundingBox();
    await frame(page, 'goto', 1.2, { ...center, height: 640 });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('ControlOrMeta');
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    await page.waitForTimeout(900);
    await frame(page, 'goto', 2.2, { ...center, height: 640 }, true);
    await page.mouse.click(box.x + box.width / 2 + 1, box.y + box.height / 2);
    await page.keyboard.up('ControlOrMeta');
    await page.waitForTimeout(1200);
    await frame(page, 'goto', 2.6, { ...center, height: 640 });
    await page.close();
  },

  // ⌘P over the center panel: the files opened last, then what matches in every repository; Enter opens one.
  async quickOpen(browser) {
    // The center panel in the middle of the window, where the palette is.
    const page = await open(browser, { left: 300, right: 300 });
    for (const path of ['app/sync/queue.ts', 'src/lib/components/PriceTag.svelte', 'src/lib/format.ts']) {
      await fileRow(page, path).click();
      await page.waitForSelector('[data-kind="diff"] .diff-body');
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(600);
    const area = { ...(await region(page, '.center')), height: 540 };
    await frame(page, 'quick-open', 0.9, area);
    await page.keyboard.press('Meta+p');
    await page.waitForSelector('[data-testid="quick-open-input"]');
    await page.waitForTimeout(300);
    await frame(page, 'quick-open', 1.6, area);
    await page.getByTestId('quick-open-input').pressSequentially('cart', { delay: 60 });
    await page.waitForTimeout(400);
    await frame(page, 'quick-open', 2.4, area);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-kind="file"] .monaco-editor .view-lines');
    await page.waitForTimeout(1200);
    await frame(page, 'quick-open', 2.2, area);
    await page.close();
  },

  async search(browser) {
    const page = await open(browser, {}, { width: 1440, height: 900 });
    await rightTab(page, 'Search');
    await page.getByTestId('search-input').fill('money');
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'Toggle Replace' }).click();
    await page.getByTestId('replace-input').fill('formatPrice');
    await page.waitForTimeout(500);
    const panel = await region(page, 'section.git');
    const last = await region(page, '[data-testid="search-line"] >> nth=-1');
    await shot(page, 'search', { ...panel, height: last.y + last.height + 16 - panel.y });
    await page.close();
  },

  // History: the day summed up, and a merge explained in the commit view.
  async history(browser) {
    const page = await open(browser, { left: 300, right: 440 });
    await page.evaluate(() => (window.__demo.summaryDelay = 50));
    // The merge a pull would bring, opened from INCOMING, explained.
    await expand(page, 'atlas-api');
    await repo(page, 'atlas-api').getByTestId('incoming-row').first().click();
    await page.waitForSelector('[data-kind="commit"] .commit-title');
    await page.getByTestId('explain-commit').click();
    await page.waitForTimeout(600);
    await rightTab(page, 'History');
    await page.waitForSelector('[data-testid="history-commit"]');
    await page.getByTestId('history-day').first().hover();
    await page.getByTestId('summarize-day').first().click();
    await page.waitForTimeout(900);
    const center = await region(page, '.center');
    await shot(page, 'history', { x: center.x, y: 0, width: 1440 - center.x, height: 900 });
    await page.close();
  },

  // The Files tab: the tree with each file's status, ignored folders dimmed; a file open in the editor.
  async files(browser) {
    const page = await open(browser, { left: 300, right: 400 }, { width: 1440, height: 900 });
    await rightTab(page, 'Files');
    const opened = async (row) => (await row.getAttribute('aria-expanded')) === 'true';
    const web = page.locator('[data-testid="files-repo"][data-repo="atlas-web"] [data-testid="tree-row"]').first();
    if (!(await opened(web))) await web.click();
    for (const name of ['src', 'lib', 'components']) {
      const row = page.locator(`[data-testid="files-repo"][data-repo="atlas-web"] [data-testid="tree-row"][data-name="${name}"]`).first();
      if (!(await opened(row))) await row.click();
      await page.waitForTimeout(150);
    }
    await page.locator('[data-testid="tree-row"][data-name="PriceTag.svelte"]').first().click();
    await page.waitForTimeout(1200);
    const panel = await region(page, 'section.git');
    await shot(page, 'files', { ...panel, height: 620 });
    await page.close();
  },

  // A file's history: the commits that changed it, the selected one's change below.
  async fileHistory(browser) {
    const page = await open(browser, { left: 300, right: 340 });
    await fileRow(page, 'src/lib/format.ts').click();
    await page.waitForSelector('[data-kind="diff"] [data-testid="view-header"]');
    await page.getByTestId('view-header').getByRole('button', { name: 'History' }).click();
    await page.waitForSelector('[data-kind="history"]');
    await page.waitForTimeout(900);
    await shot(page, 'file-history', { ...(await region(page, '.center')), height: 640 });
    await page.close();
  },

  // The terminal tab bar: a new tab in one of the repositories, and snippets.
  async tabs(browser) {
    const page = await open(browser);
    await terminals(page);
    await page.getByTestId('new-claude').click();
    await page.waitForTimeout(300);
    const left = await region(page, 'section.terminals');
    await shot(page, 'new-tab', { ...left, height: 420 });
    await page.keyboard.press('Escape');
    await page.getByTestId('snippets-button').click();
    await page.waitForTimeout(300);
    await shot(page, 'snippets', { ...left, height: 560 });
    await page.close();
  },

  async usage(browser) {
    const page = await open(browser);
    await page.getByTestId('usage').hover();
    await page.waitForTimeout(500);
    await shot(page, 'usage', { x: 1440 - 560, y: 0, width: 560, height: 360 }, { keepPointer: true });
    await page.close();
  },
};

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
await mkdir(out, { recursive: true });
await rm(frames, { recursive: true, force: true });
await mkdir(frames, { recursive: true });
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  for (const [name, scene] of Object.entries(scenes)) {
    if (only.length > 0 && !only.includes(name)) continue;
    console.log(name);
    await scene(browser);
  }
  await makeGifs();
} finally {
  await browser.close();
  server.close();
  await rm(frames, { recursive: true, force: true });
}
