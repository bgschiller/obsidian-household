export interface MapSyncState {
  /** Canonical place names (keys in config.places) under the editor cursor/selection. */
  cursorPlaces: Set<string>;
  /** Canonical place name currently hovered on the map. */
  mapHoveredPlace: string | null;
  /** Canonical place name currently clicked/selected on the map. */
  mapSelectedPlace: string | null;
  /** Waypoint-style focus mode: dim other paragraphs and only show the focused block on the map. */
  focusMode: boolean;
  /** 0-based line number of the editor cursor. */
  cursorLine: number | null;
}

type Listener = (state: MapSyncState) => void;

const states = new Map<string, MapSyncState>();
const listeners = new Map<string, Set<Listener>>();

function createDefaultState(): MapSyncState {
  return {
    cursorPlaces: new Set(),
    mapHoveredPlace: null,
    mapSelectedPlace: null,
    focusMode: false,
    cursorLine: null,
  };
}

export function getMapSyncState(path: string): MapSyncState {
  let state = states.get(path);
  if (!state) {
    state = createDefaultState();
    states.set(path, state);
  }
  return state;
}

export function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

export function updateMapSyncState(
  path: string,
  patch: Partial<MapSyncState>,
): void {
  const prev = getMapSyncState(path);
  const next: MapSyncState = {
    cursorPlaces: patch.cursorPlaces ?? prev.cursorPlaces,
    mapHoveredPlace:
      patch.mapHoveredPlace !== undefined
        ? patch.mapHoveredPlace
        : prev.mapHoveredPlace,
    mapSelectedPlace:
      patch.mapSelectedPlace !== undefined
        ? patch.mapSelectedPlace
        : prev.mapSelectedPlace,
    focusMode: patch.focusMode !== undefined ? patch.focusMode : prev.focusMode,
    cursorLine:
      patch.cursorLine !== undefined ? patch.cursorLine : prev.cursorLine,
  };

  const changed =
    !setsEqual(prev.cursorPlaces, next.cursorPlaces) ||
    prev.mapHoveredPlace !== next.mapHoveredPlace ||
    prev.mapSelectedPlace !== next.mapSelectedPlace ||
    prev.focusMode !== next.focusMode ||
    prev.cursorLine !== next.cursorLine;

  if (!changed) return;

  states.set(path, next);
  const subs = listeners.get(path);
  if (subs) {
    for (const fn of subs) fn(next);
  }
}

export function subscribeMapSync(path: string, listener: Listener): () => void {
  let subs = listeners.get(path);
  if (!subs) {
    subs = new Set();
    listeners.set(path, subs);
  }
  subs.add(listener);
  return () => {
    subs?.delete(listener);
    if (subs && subs.size === 0) {
      listeners.delete(path);
    }
  };
}
