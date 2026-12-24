export type NavigateMode = "auto" | "pedestrian" | "bicycle" | "none";

export interface MapPlace {
  name: string;
  /** Original key in `places:` when `name` is overridden by a `@[Place|Alias]` display label. */
  canonicalName?: string;
  lat: number;
  lon: number;
  navigate?: NavigateMode;
}

export interface LineRange {
  startLine: number;
  endLine: number;
}

export interface MapBlockConfig {
  navigate: NavigateMode;
  height: number;
  places: Record<string, MapPlace>;
}

export interface MapRoute {
  places: MapPlace[];
  colorIndex: number;
}

export interface MapViewData {
  pins: MapPlace[];
  routes: MapRoute[];
  pinColorIndex: Record<string, number>;
}

export const DEFAULT_MAP_HEIGHT = 420;
export const DEFAULT_NAVIGATE_MODE: NavigateMode = "auto";

/** Parse a simple KEY=VALUE env file (supports comments and optional quotes). */
export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

export function parseNavigateMode(raw: unknown): NavigateMode | undefined {
  if (raw === false || raw === "false" || raw === "none" || raw === "off") {
    return "none";
  }
  if (raw === true || raw === "true" || raw === "auto" || raw === "drive" || raw === "driving") {
    return "auto";
  }
  if (raw === "pedestrian" || raw === "walk" || raw === "walking") {
    return "pedestrian";
  }
  if (raw === "bicycle" || raw === "bike" || raw === "cycling") {
    return "bicycle";
  }
  return undefined;
}

export function resolveLegMode(
  destination: MapPlace,
  defaultMode: NavigateMode,
): NavigateMode {
  return destination.navigate ?? defaultMode;
}

function unquoteYamlKey(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
  return trimmed;
}

function quoteYamlKeyIfNeeded(key: string): string {
  if (/[:#[\]{},&*?|<>=!%@`\\]/.test(key) || /^["'\s]|\s$/.test(key)) {
    return `"${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return key;
}

/**
 * Parse the YAML body of a ```map code block.
 *
 * Supported structure:
 *   navigate: auto | pedestrian | bicycle | false | none
 *   height: 420
 *   places:
 *     Powell's Books:
 *       lat: 45.5231
 *       lon: -122.6813
 *       navigate: false
 */
export function parseMapBlock(source: string): MapBlockConfig {
  let navigate: NavigateMode = DEFAULT_NAVIGATE_MODE;
  let height = DEFAULT_MAP_HEIGHT;
  const places: Record<string, MapPlace> = {};

  let inPlaces = false;
  let currentPlaceName: string | null = null;
  let currentLat: number | null = null;
  let currentLon: number | null = null;
  let currentNav: NavigateMode | undefined = undefined;

  const flushPlace = () => {
    if (
      currentPlaceName &&
      currentLat !== null &&
      currentLon !== null &&
      Number.isFinite(currentLat) &&
      Number.isFinite(currentLon)
    ) {
      const place: MapPlace = {
        name: currentPlaceName,
        lat: currentLat,
        lon: currentLon,
      };
      if (currentNav !== undefined) place.navigate = currentNav;
      places[currentPlaceName] = place;
    }
    currentPlaceName = null;
    currentLat = null;
    currentLon = null;
    currentNav = undefined;
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0) {
      flushPlace();
      inPlaces = false;

      const colon = trimmed.indexOf(":");
      if (colon === -1) continue;
      const key = trimmed.slice(0, colon).trim();
      const val = trimmed.slice(colon + 1).trim();

      if (key === "places") {
        inPlaces = true;
      } else if (key === "navigate") {
        const parsed = parseNavigateMode(val);
        if (parsed) navigate = parsed;
      } else if (key === "height") {
        const n = Number.parseInt(val, 10);
        if (Number.isFinite(n) && n >= 150 && n <= 1600) height = n;
      }
      continue;
    }

    if (!inPlaces) continue;

    if (indent === 2 && trimmed.endsWith(":")) {
      flushPlace();
      currentPlaceName = unquoteYamlKey(trimmed.slice(0, -1));
      continue;
    }

    if (indent >= 4 && currentPlaceName) {
      const colon = trimmed.indexOf(":");
      if (colon === -1) continue;
      const key = trimmed.slice(0, colon).trim();
      const val = trimmed.slice(colon + 1).trim();
      if (key === "lat") {
        currentLat = Number.parseFloat(val);
      } else if (key === "lon" || key === "lng") {
        currentLon = Number.parseFloat(val);
      } else if (key === "navigate") {
        currentNav = parseNavigateMode(val);
      }
    }
  }

  flushPlace();
  return { navigate, height, places };
}

export function serializeMapBlock(config: MapBlockConfig): string {
  const lines: string[] = [];
  if (config.navigate !== DEFAULT_NAVIGATE_MODE) {
    lines.push(`navigate: ${config.navigate === "none" ? "false" : config.navigate}`);
  }
  if (config.height !== DEFAULT_MAP_HEIGHT) {
    lines.push(`height: ${config.height}`);
  }

  const entries = Object.values(config.places);
  if (entries.length > 0) {
    lines.push("places:");
    for (const place of entries) {
      lines.push(`  ${quoteYamlKeyIfNeeded(place.name)}:`);
      lines.push(`    lat: ${Number(place.lat.toFixed(6))}`);
      lines.push(`    lon: ${Number(place.lon.toFixed(6))}`);
      if (place.navigate !== undefined) {
        lines.push(`    navigate: ${place.navigate === "none" ? "false" : place.navigate}`);
      }
    }
  }

  return lines.join("\n");
}

export function findMapFenceRange(
  lines: string[],
  hintStart: number | null = null,
): { start: number; end: number } | null {
  const findOpen = (from: number): number | null => {
    for (let i = Math.max(0, from); i < lines.length; i++) {
      if (/^```map\s*$/.test(lines[i].trim())) return i;
    }
    return null;
  };

  const start =
    (hintStart !== null ? findOpen(hintStart) : null) ?? findOpen(0);
  if (start === null) return null;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^```+\s*$/.test(lines[i].trim())) return { start, end: i };
  }
  return null;
}

export function hasMapBlock(noteContent: string): boolean {
  return findMapFenceRange(noteContent.split(/\r?\n/)) !== null;
}

export function getMapConfigFromNote(noteContent: string): MapBlockConfig | null {
  const lines = noteContent.split(/\r?\n/);
  const range = findMapFenceRange(lines);
  if (!range) return null;
  const body = lines.slice(range.start + 1, range.end).join("\n");
  return parseMapBlock(body);
}

/** Upsert a place into the first ```map code block in a note. */
export function upsertPlaceInNote(noteContent: string, place: MapPlace): string {
  const lines = noteContent.split("\n");
  const range = findMapFenceRange(lines);
  if (!range) return noteContent;

  const body = lines.slice(range.start + 1, range.end).join("\n");
  const config = parseMapBlock(body);
  config.places[place.name] = {
    ...config.places[place.name],
    ...place,
  };
  const serialized = serializeMapBlock(config);
  const block = serialized ? ["```map", serialized, "```"] : ["```map", "```"];

  return [
    ...lines.slice(0, range.start),
    ...block,
    ...lines.slice(range.end + 1),
  ].join("\n");
}

const MENTION_RE = /@\[([^\]]+)\]/g;

export interface ParsedMention {
  target: string;
  label?: string;
  /** Character offset within the line (inclusive start, exclusive end). */
  from: number;
  to: number;
}

export function extractMentionsFromLine(line: string): ParsedMention[] {
  const mentions: ParsedMention[] = [];
  for (const match of line.matchAll(MENTION_RE)) {
    const raw = match[1];
    const from = match.index ?? 0;
    const to = from + match[0].length;
    const pipeIdx = raw.indexOf("|");
    if (pipeIdx !== -1) {
      const target = raw.slice(0, pipeIdx).trim();
      const label = raw.slice(pipeIdx + 1).trim();
      if (target) {
        mentions.push(label ? { target, label, from, to } : { target, from, to });
      }
    } else {
      const target = raw.trim();
      if (target) mentions.push({ target, from, to });
    }
  }
  return mentions;
}

export function resolvePlaceName(
  target: string,
  places: Record<string, MapPlace>,
): MapPlace | null {
  if (places[target]) return places[target];
  const lower = target.toLowerCase();
  for (const place of Object.values(places)) {
    if (place.name.toLowerCase() === lower) return place;
  }
  return null;
}

/**
 * Find all `@[...]` mentions overlapping the character range `[from, to]` in `noteContent`.
 * Ignores mentions inside fenced code blocks.
 */
export function findMentionsInRange(
  noteContent: string,
  from: number,
  to: number,
): ParsedMention[] {
  const results: ParsedMention[] = [];
  const lines = noteContent.split("\n");
  let offset = 0;
  let inFence = false;

  for (const rawLine of lines) {
    const lineStart = offset;
    const lineEnd = lineStart + rawLine.length;
    offset = lineEnd + 1;

    if (/^```/.test(rawLine.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (lineEnd < from || lineStart > to) continue;

    for (const m of extractMentionsFromLine(rawLine)) {
      const absFrom = lineStart + m.from;
      const absTo = lineStart + m.to;
      if (absFrom <= to && absTo >= from) {
        results.push({ ...m, from: absFrom, to: absTo });
      }
    }
  }
  return results;
}

/**
 * Find the contiguous non-blank paragraph/list block containing `cursorLine` (0-based).
 * Returns null if `cursorLine` is blank or inside a fenced code block.
 */
export function findFocusedBlockRange(
  noteContent: string,
  cursorLine: number,
): LineRange | null {
  const lines = noteContent.split(/\r?\n/);
  if (cursorLine < 0 || cursorLine >= lines.length) return null;

  // Determine which lines are inside fenced code blocks
  const fenced = new Array<boolean>(lines.length).fill(false);
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^```/.test(lines[i].trim())) {
      fenced[i] = true;
      inFence = !inFence;
    } else if (inFence) {
      fenced[i] = true;
    }
  }

  if (fenced[cursorLine] || lines[cursorLine].trim() === "") {
    return null;
  }

  let startLine = cursorLine;
  while (startLine > 0 && !fenced[startLine - 1] && lines[startLine - 1].trim() !== "") {
    startLine--;
  }

  let endLine = cursorLine;
  while (
    endLine < lines.length - 1 &&
    !fenced[endLine + 1] &&
    lines[endLine + 1].trim() !== ""
  ) {
    endLine++;
  }

  return { startLine, endLine };
}

function resolvePlace(
  name: string,
  places: Record<string, MapPlace>,
  lowerIndex: Map<string, MapPlace>,
): MapPlace | null {
  return places[name] ?? lowerIndex.get(name.toLowerCase()) ?? null;
}

/**
 * Extract pins, list color groups, and ordered-list routes from a note's Markdown prose.
 * - Ignores fenced code blocks (including ```map itself).
 * - Each contiguous list (ordered or unordered) with >= 1 resolved place gets its own colorIndex.
 * - Ordered lists (`1.`, `2.`, ...) with >= 2 resolved places also become routes with that colorIndex.
 * - Pins are all unique resolved @[Place] mentions in prose; if prose has zero mentions,
 *   falls back to all places in `config.places`.
 */
export function extractMapView(
  noteContent: string,
  config: MapBlockConfig,
  options?: { focusRange?: LineRange | null },
): MapViewData {
  const focusRange = options?.focusRange ?? null;
  const lowerIndex = new Map<string, MapPlace>();
  for (const place of Object.values(config.places)) {
    lowerIndex.set(place.name.toLowerCase(), place);
  }

  const seenPins = new Map<string, MapPlace>();
  const routes: MapRoute[] = [];
  const pinColorIndex: Record<string, number> = {};

  let inFence = false;
  let nextColorIndex = 0;
  let currentList: {
    kind: "ordered" | "unordered";
    places: MapPlace[];
    hasFocusedLine: boolean;
  } | null = null;

  const flushList = () => {
    if (currentList && currentList.places.length > 0) {
      const colorIndex = nextColorIndex++;
      if (!focusRange || currentList.hasFocusedLine) {
        for (const p of currentList.places) {
          if (pinColorIndex[p.name] === undefined) {
            pinColorIndex[p.name] = colorIndex;
          }
        }
        if (currentList.kind === "ordered" && currentList.places.length >= 2) {
          routes.push({ places: currentList.places, colorIndex });
        }
      }
    }
    currentList = null;
  };

  const lines = noteContent.split(/\r?\n/);
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    const trimmed = rawLine.trim();

    if (/^```/.test(trimmed)) {
      flushList();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const inFocus =
      !focusRange ||
      (lineIdx >= focusRange.startLine && lineIdx <= focusRange.endLine);

    const isOrderedItem = /^\s*\d+\.\s+/.test(rawLine);
    const isUnorderedItem = /^\s*[-*+]\s+/.test(rawLine);
    const isBlank = trimmed === "";
    const isIndentedContinuation =
      currentList !== null && /^\s{2,}/.test(rawLine) && !isOrderedItem && !isUnorderedItem;

    if (isOrderedItem) {
      if (currentList && currentList.kind !== "ordered") flushList();
      if (!currentList) {
        currentList = { kind: "ordered", places: [], hasFocusedLine: false };
      }
    } else if (isUnorderedItem) {
      if (currentList && currentList.kind !== "unordered") flushList();
      if (!currentList) {
        currentList = { kind: "unordered", places: [], hasFocusedLine: false };
      }
    } else if (isBlank || !isIndentedContinuation) {
      flushList();
    }

    if (currentList && inFocus) {
      currentList.hasFocusedLine = true;
    }

    const mentions = extractMentionsFromLine(rawLine);
    for (const mention of mentions) {
      const resolved = resolvePlace(mention.target, config.places, lowerIndex);
      if (!resolved) continue;
      const pinPlace: MapPlace = mention.label
        ? { ...resolved, name: mention.label, canonicalName: resolved.name }
        : resolved;
      if (inFocus) {
        const existing = seenPins.get(resolved.name);
        if (!existing || (mention.label && existing.name === resolved.name)) {
          seenPins.set(resolved.name, pinPlace);
        }
      }
      if (currentList) {
        currentList.places.push(
          inFocus ? (seenPins.get(resolved.name) ?? pinPlace) : pinPlace,
        );
      }
    }
  }

  flushList();

  const pins = focusRange
    ? Array.from(seenPins.values())
    : seenPins.size > 0
      ? Array.from(seenPins.values())
      : Object.values(config.places);

  return { pins, routes, pinColorIndex };
}

/** Decode a precision-6 polyline (Valhalla / Stadia Maps) into [lon, lat][] pairs. */
export function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLon = result & 1 ? ~(result >> 1) : result >> 1;
    lon += dLon;

    coords.push([lon / 1e6, lat / 1e6]);
  }

  return coords;
}

export function computePlacesCenter(
  places: MapPlace[],
): { lat: number; lon: number } | null {
  if (places.length === 0) return null;
  let lat = 0;
  let lon = 0;
  for (const p of places) {
    lat += p.lat;
    lon += p.lon;
  }
  return { lat: lat / places.length, lon: lon / places.length };
}
