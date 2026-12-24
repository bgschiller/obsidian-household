import {
  LngLatBounds,
  Map as MapLibreMap,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
} from "maplibre-gl";
import workerSource from "virtual:maplibre-worker";
import {
  MarkdownRenderChild,
  TFile,
  type App,
  type MarkdownPostProcessorContext,
} from "obsidian";
import {
  extractMapView,
  parseMapBlock,
  resolveLegMode,
  type MapBlockConfig,
  type MapPlace,
} from "./map-data";
import {
  fetchRouteLeg,
  getStadiaStyleUrl,
  readStadiaApiKey,
} from "./stadia";

const ROUTE_COLORS = [
  "#4c6ef5",
  "#e64980",
  "#12b886",
  "#f59f00",
  "#7950f2",
  "#fa5252",
];

let workerUrlInitialized = false;

function ensureMapLibreWorker(): void {
  if (workerUrlInitialized) return;
  const blob = new Blob([workerSource], { type: "text/javascript" });
  setWorkerUrl(URL.createObjectURL(blob));
  workerUrlInitialized = true;
}

/** Interactive MapLibre GL map rendered inside a ```map code block. */
export class MapWidget extends MarkdownRenderChild {
  private config: MapBlockConfig;
  private map: MapLibreMap | null = null;
  private apiKey: string | null = null;
  private currentPins: MapPlace[] = [];
  private refreshTimer: number | null = null;
  private routeSeq = 0;
  private destroyed = false;

  constructor(
    source: string,
    private ctx: MarkdownPostProcessorContext,
    private app: App,
    containerEl: HTMLElement,
  ) {
    super(containerEl);
    this.config = parseMapBlock(source);
  }

  async onload(): Promise<void> {
    this.apiKey = await readStadiaApiKey(this.app);
    if (this.destroyed) return;

    if (!this.apiKey) {
      this.renderMissingKey();
      return;
    }

    this.renderMapShell();
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.path === this.ctx.sourcePath) {
          this.scheduleRefresh();
        }
      }),
    );
  }

  onunload(): void {
    this.destroyed = true;
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.map?.remove();
    this.map = null;
  }

  private renderMissingKey(): void {
    this.containerEl.empty();
    const box = this.containerEl.createDiv({ cls: "household-map-notice" });
    box.createEl("strong", { text: "Map needs a Stadia Maps API key" });
    box.createEl("p", {
      text: 'Add STADIA_API_KEY=your_key to the "env" file at the root of your vault.',
    });
  }

  private renderMapShell(): void {
    this.containerEl.empty();
    const root = this.containerEl.createDiv({ cls: "household-map" });
    root.style.height = `${this.config.height}px`;

    const canvasHost = root.createDiv({ cls: "household-map-canvas" });

    const toolbar = root.createDiv({ cls: "household-map-toolbar" });
    const centerBtn = toolbar.createEl("button", {
      text: "Center",
      cls: "household-map-btn",
      attr: { type: "button", title: "Fit all places in view" },
    });
    this.registerDomEvent(centerBtn, "click", (ev) => {
      ev.preventDefault();
      this.fitToPins();
    });

    ensureMapLibreWorker();
    const isDark = document.body.classList.contains("theme-dark");
    const apiKey = this.apiKey!;
    const map = new MapLibreMap({
      container: canvasHost,
      style: getStadiaStyleUrl(isDark, apiKey),
      center: [-122.6765, 45.5231],
      zoom: 11,
      attributionControl: { compact: true },
      transformRequest: (url) => {
        if (
          url.startsWith("https://tiles.stadiamaps.com/") &&
          !url.includes("api_key=")
        ) {
          const sep = url.includes("?") ? "&" : "?";
          return { url: `${url}${sep}api_key=${encodeURIComponent(apiKey)}` };
        }
        return { url };
      },
    });
    this.map = map;

    map.on("error", (ev) => {
      console.error("[obsidian-household/map]", ev.error);
    });

    map.on("load", () => {
      if (this.destroyed) return;
      map.resize();
      this.setupLayers(map);
      void this.refreshData(true);
    });
  }

  private setupLayers(map: MapLibreMap): void {
    map.addSource("household-routes", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
      id: "household-routes-line",
      type: "line",
      source: "household-routes",
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 4,
        "line-opacity": 0.85,
      },
    });

    map.addSource("household-places", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
      id: "household-places-pin",
      type: "circle",
      source: "household-places",
      paint: {
        "circle-radius": 7,
        "circle-color": ["get", "color"],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.5,
      },
    });

    map.addLayer({
      id: "household-places-label",
      type: "symbol",
      source: "household-places",
      layout: {
        "text-field": ["get", "name"],
        "text-size": 12,
        "text-offset": [0, 1.1],
        "text-anchor": "top",
      },
      paint: {
        "text-color": document.body.classList.contains("theme-dark")
          ? "#f1f3f5"
          : "#212529",
        "text-halo-color": document.body.classList.contains("theme-dark")
          ? "#1a1b1e"
          : "#ffffff",
        "text-halo-width": 2,
      },
    });

    map.on("mouseenter", "household-places-pin", () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "household-places-pin", () => {
      map.getCanvas().style.cursor = "";
    });

    map.on("click", "household-places-pin", (ev) => {
      const feature = ev.features?.[0];
      if (!feature || feature.geometry.type !== "Point") return;
      const [lon, lat] = feature.geometry.coordinates as [number, number];
      const name = String(feature.properties?.name ?? "");

      const popupEl = document.createElement("div");
      popupEl.className = "household-map-popup";
      const title = document.createElement("div");
      title.className = "household-map-popup-title";
      title.textContent = name;
      popupEl.appendChild(title);

      const link = document.createElement("a");
      link.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lon}`)}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Open in Maps";
      popupEl.appendChild(link);

      new Popup({ offset: 12 })
        .setLngLat([lon, lat])
        .setDOMContent(popupEl)
        .addTo(map);
    });
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshData(false);
    }, 400);
  }

  private async refreshData(fitBounds: boolean): Promise<void> {
    if (!this.map || !this.apiKey || this.destroyed) return;

    const file = this.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    if (!(file instanceof TFile)) return;

    const noteContent = await this.app.vault.cachedRead(file);
    if (this.destroyed || !this.map) return;

    const view = extractMapView(noteContent, this.config);
    this.currentPins = view.pins;

    const placesSource = this.map.getSource("household-places") as
      | GeoJSONSource
      | undefined;
    placesSource?.setData({
      type: "FeatureCollection",
      features: view.pins.map((place) => {
        const colorIdx = view.pinColorIndex[place.name];
        const color =
          colorIdx !== undefined
            ? ROUTE_COLORS[colorIdx % ROUTE_COLORS.length]
            : "#495057";
        return {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [place.lon, place.lat],
          },
          properties: {
            name: place.name,
            color,
          },
        };
      }),
    });

    if (fitBounds && view.pins.length > 0) {
      this.fitToPins(false);
    }

    const seq = ++this.routeSeq;
    const routeFeatures = await Promise.all(
      view.routes.map(async (route) => {
        const coords: [number, number][] = [];
        for (let i = 0; i < route.places.length - 1; i++) {
          const from = route.places[i];
          const to = route.places[i + 1];
          const mode = resolveLegMode(to, this.config.navigate);
          const legCoords =
            mode === "none"
              ? ([
                  [from.lon, from.lat],
                  [to.lon, to.lat],
                ] as [number, number][])
              : await fetchRouteLeg(from, to, mode, this.apiKey!);

          if (coords.length > 0 && legCoords.length > 0) {
            coords.push(...legCoords.slice(1));
          } else {
            coords.push(...legCoords);
          }
        }
        return {
          type: "Feature" as const,
          geometry: {
            type: "LineString" as const,
            coordinates: coords,
          },
          properties: {
            color: ROUTE_COLORS[route.colorIndex % ROUTE_COLORS.length],
          },
        };
      }),
    );

    if (this.destroyed || !this.map || seq !== this.routeSeq) return;
    const routesSource = this.map.getSource("household-routes") as
      | GeoJSONSource
      | undefined;
    routesSource?.setData({
      type: "FeatureCollection",
      features: routeFeatures,
    });
  }

  private fitToPins(animate = true): void {
    if (!this.map || this.currentPins.length === 0) return;

    if (this.currentPins.length === 1) {
      const p = this.currentPins[0];
      this.map.flyTo({
        center: [p.lon, p.lat],
        zoom: 13,
        duration: animate ? 400 : 0,
      });
      return;
    }

    const bounds = new LngLatBounds();
    for (const p of this.currentPins) {
      bounds.extend([p.lon, p.lat]);
    }
    this.map.fitBounds(bounds, {
      padding: 48,
      maxZoom: 15,
      duration: animate ? 400 : 0,
    });
  }
}
