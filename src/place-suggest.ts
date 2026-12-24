import {
  EditorSuggest,
  Notice,
  TFile,
  type App,
  type Editor,
  type EditorPosition,
  type EditorSuggestContext,
  type EditorSuggestTriggerInfo,
} from "obsidian";
import {
  computePlacesCenter,
  getMapConfigFromNote,
  hasMapBlock,
  upsertPlaceInNote,
} from "./map-data";
import { autocompletePlaces, readStadiaApiKey } from "./stadia";

interface PlaceSuggestion {
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  source: "local" | "remote";
}

function isInsideFence(editor: Editor, lineNum: number): boolean {
  let inFence = false;
  for (let i = 0; i <= lineNum; i++) {
    if (/^```/.test(editor.getLine(i).trim())) {
      inFence = !inFence;
    }
  }
  return inFence;
}

export class PlaceSuggest extends EditorSuggest<PlaceSuggestion> {
  private debounceTimer: number | null = null;
  private requestSeq = 0;

  constructor(app: App) {
    super(app);
  }

  onTrigger(
    cursor: EditorPosition,
    editor: Editor,
    _file: TFile | null,
  ): EditorSuggestTriggerInfo | null {
    const line = editor.getLine(cursor.line).slice(0, cursor.ch);
    const match = line.match(/(?:^|[\s([{-])@([^\[\]\n@]*)$/);
    if (!match) return null;

    if (isInsideFence(editor, cursor.line)) return null;
    if (!hasMapBlock(editor.getValue())) return null;

    const query = match[1];
    const startCh = cursor.ch - query.length - 1;
    return {
      start: { line: cursor.line, ch: startCh },
      end: cursor,
      query,
    };
  }

  async getSuggestions(
    context: EditorSuggestContext,
  ): Promise<PlaceSuggestion[]> {
    const query = context.query.trim();
    const noteContent = context.editor.getValue();
    const config = getMapConfigFromNote(noteContent);
    const existingPlaces = config ? Object.values(config.places) : [];

    const lowerQuery = query.toLowerCase();
    const localMatches: PlaceSuggestion[] = existingPlaces
      .filter((p) => !lowerQuery || p.name.toLowerCase().includes(lowerQuery))
      .map((p) => ({
        name: p.name,
        subtitle: "In this map",
        lat: p.lat,
        lon: p.lon,
        source: "local",
      }));

    if (query.length < 3) {
      return localMatches;
    }

    const seq = ++this.requestSeq;
    const remoteMatches = await this.debouncedAutocomplete(
      query,
      computePlacesCenter(existingPlaces),
      seq,
    );

    if (seq !== this.requestSeq) return localMatches;

    const localNames = new Set(localMatches.map((m) => m.name.toLowerCase()));
    const merged = [...localMatches];
    for (const r of remoteMatches) {
      if (localNames.has(r.name.toLowerCase())) continue;
      merged.push(r);
    }
    return merged;
  }

  private debouncedAutocomplete(
    query: string,
    focus: { lat: number; lon: number } | null,
    seq: number,
  ): Promise<PlaceSuggestion[]> {
    return new Promise((resolve) => {
      if (this.debounceTimer !== null) {
        window.clearTimeout(this.debounceTimer);
      }
      this.debounceTimer = window.setTimeout(async () => {
        if (seq !== this.requestSeq) {
          resolve([]);
          return;
        }
        const apiKey = await readStadiaApiKey(this.app);
        if (!apiKey) {
          resolve([]);
          return;
        }
        try {
          const candidates = await autocompletePlaces(query, apiKey, focus);
          resolve(
            candidates.map((c) => ({
              name: c.name,
              subtitle: c.label,
              lat: c.lat,
              lon: c.lon,
              source: "remote",
            })),
          );
        } catch {
          resolve([]);
        }
      }, 250);
    });
  }

  renderSuggestion(item: PlaceSuggestion, el: HTMLElement): void {
    el.addClass("household-place-suggestion");
    el.createDiv({ text: item.name, cls: "household-place-suggestion-name" });
    el.createDiv({
      text: item.subtitle,
      cls: "household-place-suggestion-sub",
    });
  }

  selectSuggestion(
    item: PlaceSuggestion,
    _evt: MouseEvent | KeyboardEvent,
  ): void {
    if (!this.context) return;
    const { editor, start, end, file } = this.context;

    let finalName = item.name;
    if (item.source === "remote") {
      const config = getMapConfigFromNote(editor.getValue());
      const existing = config?.places[finalName];
      if (
        existing &&
        (Math.abs(existing.lat - item.lat) > 0.001 ||
          Math.abs(existing.lon - item.lon) > 0.001)
      ) {
        finalName = item.subtitle;
      }
    }

    editor.replaceRange(`@[${finalName}]`, start, end);

    if (item.source === "remote" && file instanceof TFile) {
      void this.app.vault
        .process(file, (data) =>
          upsertPlaceInNote(data, {
            name: finalName,
            lat: item.lat,
            lon: item.lon,
          }),
        )
        .catch(() => {
          new Notice(`Failed to save "${finalName}" to map block.`);
        });
    }
  }
}
