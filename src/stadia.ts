import { requestUrl, type App } from "obsidian";
import {
  decodePolyline6,
  parseEnvFile,
  type MapPlace,
  type NavigateMode,
} from "./map-data";

export interface AutocompleteCandidate {
  name: string;
  label: string;
  lat: number;
  lon: number;
}

const routeCache = new Map<string, [number, number][]>();

export async function readStadiaApiKey(app: App): Promise<string | null> {
  try {
    const content = await app.vault.adapter.read("env");
    const env = parseEnvFile(content);
    const key = env["STADIA_API_KEY"]?.trim();
    return key || null;
  } catch {
    return null;
  }
}

export function getStadiaStyleUrl(dark: boolean, apiKey: string): string {
  const style = dark ? "alidade_smooth_dark" : "alidade_smooth";
  return `https://tiles.stadiamaps.com/styles/${style}.json?api_key=${encodeURIComponent(apiKey)}`;
}

interface PeliasFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    label?: string;
    housenumber?: string;
    street?: string;
    locality?: string;
    region_a?: string;
  };
}

function formatSubtitle(props: NonNullable<PeliasFeature["properties"]>): string {
  const streetAddr = [props.housenumber, props.street].filter(Boolean).join(" ").trim();
  const label = props.label?.trim() || "";
  if (streetAddr && !label.toLowerCase().includes(streetAddr.toLowerCase())) {
    const locationPart = [props.locality, props.region_a].filter(Boolean).join(", ");
    return locationPart ? `${streetAddr}, ${locationPart}` : `${streetAddr} · ${label}`;
  }
  return label || props.name?.trim() || "";
}

export async function autocompletePlaces(
  query: string,
  apiKey: string,
  focus?: { lat: number; lon: number } | null,
): Promise<AutocompleteCandidate[]> {
  const params = new URLSearchParams({
    text: query,
    api_key: apiKey,
    size: "8",
  });
  if (focus) {
    params.set("focus.point.lat", String(focus.lat));
    params.set("focus.point.lon", String(focus.lon));
  }

  const res = await requestUrl({
    url: `https://api.stadiamaps.com/geocoding/v1/autocomplete?${params.toString()}`,
    method: "GET",
  });

  const features: PeliasFeature[] = res.json?.features ?? [];
  const candidates: AutocompleteCandidate[] = [];
  for (const f of features) {
    const coords = f.geometry?.coordinates;
    const name = f.properties?.name?.trim();
    if (!coords || coords.length < 2 || !name) continue;
    candidates.push({
      name,
      label: formatSubtitle(f.properties ?? {}),
      lon: coords[0],
      lat: coords[1],
    });
  }
  return candidates;
}

function legCacheKey(
  from: MapPlace,
  to: MapPlace,
  mode: Exclude<NavigateMode, "none">,
): string {
  return `${from.lon.toFixed(5)},${from.lat.toFixed(5)}_${to.lon.toFixed(5)},${to.lat.toFixed(5)}_${mode}`;
}

export async function fetchRouteLeg(
  from: MapPlace,
  to: MapPlace,
  mode: Exclude<NavigateMode, "none">,
  apiKey: string,
): Promise<[number, number][]> {
  const key = legCacheKey(from, to, mode);
  const cached = routeCache.get(key);
  if (cached) return cached;

  const fallback: [number, number][] = [
    [from.lon, from.lat],
    [to.lon, to.lat],
  ];

  try {
    const res = await requestUrl({
      url: `https://api.stadiamaps.com/route/v1?api_key=${encodeURIComponent(apiKey)}`,
      method: "POST",
      contentType: "application/json",
      body: JSON.stringify({
        locations: [
          { lat: from.lat, lon: from.lon, type: "break" },
          { lat: to.lat, lon: to.lon, type: "break" },
        ],
        costing: mode,
      }),
    });

    const shape: string | undefined = res.json?.trip?.legs?.[0]?.shape;
    if (!shape) return fallback;

    const coords = decodePolyline6(shape);
    if (coords.length < 2) return fallback;

    routeCache.set(key, coords);
    return coords;
  } catch {
    return fallback;
  }
}
