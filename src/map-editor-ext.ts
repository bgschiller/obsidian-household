import { RangeSetBuilder, StateEffect, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { editorInfoField } from "obsidian";
import {
  extractMentionsFromLine,
  findFocusedBlockRange,
  findMentionsInRange,
  getMapConfigFromNote,
  hasMapBlock,
  resolvePlaceName,
} from "./map-data";
import {
  getMapSyncState,
  subscribeMapSync,
  updateMapSyncState,
} from "./map-sync";

const mapSyncRefreshEffect = StateEffect.define<null>();

const highlightMark = Decoration.mark({ class: "household-place-highlight" });
const focusDimLine = Decoration.line({ class: "household-focus-dimmed" });

function getFilePath(view: EditorView): string | null {
  try {
    return view.state.field(editorInfoField, false)?.file?.path ?? null;
  } catch {
    return null;
  }
}

export function createMapEditorExtension(): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none;
      private currentPath: string | null = null;
      private unsubscribe: (() => void) | null = null;

      constructor(private view: EditorView) {
        this.ensureSubscription();
        this.publishCursor();
        this.decorations = this.buildDecorations();
      }

      update(update: ViewUpdate): void {
        this.ensureSubscription();

        const syncRefreshed = update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(mapSyncRefreshEffect)),
        );

        if (update.docChanged || update.selectionSet) {
          this.publishCursor();
        }

        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          syncRefreshed
        ) {
          this.decorations = this.buildDecorations();
        }
      }

      destroy(): void {
        this.unsubscribe?.();
        this.unsubscribe = null;
      }

      private ensureSubscription(): void {
        const path = getFilePath(this.view);
        if (path === this.currentPath) return;

        this.unsubscribe?.();
        this.unsubscribe = null;
        this.currentPath = path;

        if (path) {
          this.unsubscribe = subscribeMapSync(path, () => {
            // Defer dispatch out of any synchronous update cycle
            window.requestAnimationFrame(() => {
              if (this.currentPath === path) {
                this.view.dispatch({ effects: mapSyncRefreshEffect.of(null) });
              }
            });
          });
        }
      }

      private publishCursor(): void {
        const path = this.currentPath;
        if (!path) return;

        const docText = this.view.state.doc.toString();
        if (!hasMapBlock(docText)) return;

        const config = getMapConfigFromNote(docText);
        const sel = this.view.state.selection.main;
        const cursorLine = this.view.state.doc.lineAt(sel.head).number - 1;

        const cursorPlaces = new Set<string>();
        if (config) {
          const mentions = findMentionsInRange(docText, sel.from, sel.to);
          for (const m of mentions) {
            const resolved = resolvePlaceName(m.target, config.places);
            if (resolved) cursorPlaces.add(resolved.name);
          }
        }

        updateMapSyncState(path, { cursorPlaces, cursorLine });
      }

      private buildDecorations(): DecorationSet {
        const path = this.currentPath;
        if (!path) return Decoration.none;

        const doc = this.view.state.doc;
        const docText = doc.toString();
        if (!hasMapBlock(docText)) return Decoration.none;

        const sync = getMapSyncState(path);
        const activeMapPlace = sync.mapHoveredPlace ?? sync.mapSelectedPlace;
        const focusRange =
          sync.focusMode && sync.cursorLine !== null
            ? findFocusedBlockRange(docText, sync.cursorLine)
            : null;

        if (!activeMapPlace && !focusRange) {
          return Decoration.none;
        }

        const config = activeMapPlace ? getMapConfigFromNote(docText) : null;

        // Track fenced lines across the doc so we never dim or highlight inside ``` blocks
        const totalLines = doc.lines;
        const fenced = new Array<boolean>(totalLines).fill(false);
        let inFence = false;
        for (let i = 1; i <= totalLines; i++) {
          const text = doc.line(i).text;
          if (/^```/.test(text.trim())) {
            fenced[i - 1] = true;
            inFence = !inFence;
          } else if (inFence) {
            fenced[i - 1] = true;
          }
        }

        const builder = new RangeSetBuilder<Decoration>();

        for (const { from, to } of this.view.visibleRanges) {
          const startLineNum = doc.lineAt(from).number;
          const endLineNum = doc.lineAt(to).number;

          for (let lineNum = startLineNum; lineNum <= endLineNum; lineNum++) {
            const lineIdx = lineNum - 1;
            if (fenced[lineIdx]) continue;

            const line = doc.line(lineNum);

            if (
              focusRange &&
              (lineIdx < focusRange.startLine || lineIdx > focusRange.endLine)
            ) {
              builder.add(line.from, line.from, focusDimLine);
            }

            if (activeMapPlace && config) {
              for (const m of extractMentionsFromLine(line.text)) {
                const resolved = resolvePlaceName(m.target, config.places);
                if (resolved && resolved.name === activeMapPlace) {
                  builder.add(
                    line.from + m.from,
                    line.from + m.to,
                    highlightMark,
                  );
                }
              }
            }
          }
        }

        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    },
  );
}
