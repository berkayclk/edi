// ⌘-click in the file view: an import's path opens its file, an imported name opens where it is exported, and a
// name declared in the file goes to its declaration. It is Monaco's own go-to-definition (the underline and code
// preview while ⌘ is held, the click, F12, Peek), with a provider that reads the text and the main process
// finding the files.
import type * as MonacoApi from 'monaco-esm/editor/editor.api.js';
import type { DefinitionQuery, DefinitionResult } from '../../../shared/api';
import { targetAt } from '../../../shared/codeNav';
import { edi } from '../../bridge';

type Monaco = typeof MonacoApi;
type Model = MonacoApi.editor.ITextModel;
type Editor = MonacoApi.editor.ICodeEditor;

/** A file of a repository, as the file view names it. */
export interface FilePlace {
  repoPath: string;
  path: string;
}

/** Where a ⌘-click goes in another file: 1-based line and column, and the length to select. */
export interface GoToTarget extends FilePlace {
  line: number;
  column: number;
  length: number;
}

/** The languages whose imports and names it reads. */
export const NAVIGABLE = ['typescript', 'tsx', 'javascript', 'jsx', 'svelte'];
/** Other files' models are named with this scheme; opening one opens the file in edi. */
const SCHEME = 'edi-goto';
/** Models of other files, kept for the code preview under ⌘ and for Peek; the oldest go first. */
const MAX_PREVIEWS = 12;
/** A lookup is reused this long, while the pointer moves over the same name. */
const CACHE_MS = 4000;
/** The code preview under ⌘ shows the definition's statement up to this many lines; Monaco cuts a longer one by its indentation. */
const PREVIEW_LINES = 8;

const places = new WeakMap<Model, FilePlace>();
const openers = new WeakMap<Editor, (target: GoToTarget) => void>();
/** The file behind each other-file model's address, and the selection last found in it. */
const files = new Map<string, { place: FilePlace; last: GoToTarget }>();
const previews = new Map<string, Model>();
const lookups = new Map<string, { at: number; result: Promise<DefinitionResult> }>();

/** Which file a document is: its imports are read relative to it. */
export const setPlace = (model: Model, place: FilePlace) => places.set(model, place);
/** What an editor does to go to another file. */
export const setOpener = (editor: Editor, open: (target: GoToTarget) => void) => openers.set(editor, open);

function lookup(place: FilePlace, query: DefinitionQuery): Promise<DefinitionResult> {
  const key = JSON.stringify([place.repoPath, place.path, query.specifier, query.name]);
  const now = Date.now();
  const cached = lookups.get(key);
  if (cached && now - cached.at < CACHE_MS) return cached.result;
  const result = edi.findDefinition(place.repoPath, place.path, query).catch((): DefinitionResult => ({ ok: false, error: 'Lookup failed' }));
  for (const [old, entry] of lookups) if (now - entry.at >= CACHE_MS) lookups.delete(old);
  lookups.set(key, { at: now, result });
  return result;
}

/** A model with the other file's text, so ⌘ can show its code and Peek can open it. */
async function preview(monaco: Monaco, uri: MonacoApi.Uri, place: FilePlace, languageFor: (path: string) => Promise<string | null>): Promise<void> {
  const key = uri.toString();
  const content = await edi.readFile(place.repoPath, place.path).catch(() => null);
  if (!content?.ok || content.kind !== 'text') return;
  const kept = previews.get(key);
  previews.delete(key);
  if (kept && !kept.isDisposed()) {
    if (kept.getValue() !== content.text) kept.setValue(content.text);
    previews.set(key, kept);
    return;
  }
  const language = await languageFor(place.path);
  previews.set(key, monaco.editor.getModel(uri) ?? monaco.editor.createModel(content.text, language ?? undefined, uri));
  while (previews.size > MAX_PREVIEWS) {
    const [oldest, model] = previews.entries().next().value!;
    previews.delete(oldest);
    model.dispose();
  }
}

function rangeOf(monaco: Monaco, model: Model, start: number, end: number): MonacoApi.Range {
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(end);
  return new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column);
}

/**
 * The statement a definition starts on, for the preview: lines until its brackets close (one for
 * `export const a = 1;`, a function's whole body when short).
 */
function statementRange(monaco: Monaco, model: Model | undefined, line: number): MonacoApi.Range {
  if (model && !model.isDisposed() && line <= model.getLineCount()) {
    let depth = 0;
    const last = Math.min(model.getLineCount(), line + PREVIEW_LINES - 1);
    for (let current = line; current <= last; current++) {
      for (const char of model.getLineContent(current)) {
        if (char === '{' || char === '(' || char === '[') depth++;
        else if (char === '}' || char === ')' || char === ']') depth--;
      }
      if (depth <= 0) return new monaco.Range(line, 1, current, model.getLineMaxColumn(current));
    }
  }
  return new monaco.Range(line, 1, line + PREVIEW_LINES, 1);
}

/** A definition at a line and column: its statement for the preview, its name for the selection. */
function link(monaco: Monaco, uri: MonacoApi.Uri, model: Model | undefined, line: number, column: number, length: number, originSelectionRange: MonacoApi.Range) {
  return {
    uri,
    range: statementRange(monaco, model, line),
    targetSelectionRange: new monaco.Range(line, column, line, column + length),
    originSelectionRange,
  };
}

async function definition(monaco: Monaco, model: Model, position: MonacoApi.Position, languageFor: (path: string) => Promise<string | null>) {
  const place = places.get(model);
  if (!place) return null;
  const target = targetAt(model.getValue(), model.getOffsetAt(position));
  if (!target) return null;
  const originSelectionRange = rangeOf(monaco, model, target.start, target.end);
  if (target.kind === 'local') {
    const at = model.getPositionAt(target.at);
    return [link(monaco, model.uri, model, at.lineNumber, at.column, target.length, originSelectionRange)];
  }
  const result = await lookup(place, { specifier: target.specifier, name: target.kind === 'import' ? target.name : null });
  if (!result.ok || model.isDisposed()) return null;
  if (result.path === place.path) return [link(monaco, model.uri, model, result.line, result.column, result.length, originSelectionRange)];
  const goal: GoToTarget = { repoPath: place.repoPath, path: result.path, line: result.line, column: result.column, length: result.length };
  const uri = monaco.Uri.from({ scheme: SCHEME, path: `${place.repoPath}/${result.path}` });
  files.set(uri.toString(), { place: { repoPath: place.repoPath, path: result.path }, last: goal });
  await preview(monaco, uri, goal, languageFor);
  return [link(monaco, uri, previews.get(uri.toString()), result.line, result.column, result.length, originSelectionRange)];
}

let installed = false;

/**
 * Hooks the providers into Monaco once. `languageFor`: the Monaco language for a file's path (loading its
 * colors), for the other files' models.
 */
export function installGoTo(monaco: Monaco, languageFor: (path: string) => Promise<string | null>): void {
  if (installed) return;
  installed = true;
  for (const id of NAVIGABLE) {
    monaco.languages.registerDefinitionProvider(id, { provideDefinition: (model, position) => definition(monaco, model, position, languageFor) });
  }
  monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, selectionOrPosition) {
      if (resource.scheme !== SCHEME) return false;
      const file = files.get(resource.toString());
      const open = openers.get(source);
      if (!file || !open) return false;
      const at =
        selectionOrPosition === undefined
          ? { line: 1, column: 1 }
          : 'startLineNumber' in selectionOrPosition
            ? { line: selectionOrPosition.startLineNumber, column: selectionOrPosition.startColumn }
            : { line: selectionOrPosition.lineNumber, column: selectionOrPosition.column };
      // Monaco hands over where the selection starts; its length is the one found.
      const length = file.last.line === at.line && file.last.column === at.column ? file.last.length : 0;
      open({ ...file.place, ...at, length });
      return true;
    },
  });
}
