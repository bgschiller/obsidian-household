import { describe, expect, it } from "vitest";
import {
  computePlacesCenter,
  decodePolyline6,
  extractMapView,
  findFocusedBlockRange,
  findMentionsInRange,
  hasMapBlock,
  parseEnvFile,
  parseMapBlock,
  resolveLegMode,
  serializeMapBlock,
  upsertPlaceInNote,
} from "./map-data";

describe("parseEnvFile", () => {
  it("parses KEY=VALUE, ignores comments and strips quotes", () => {
    const env = parseEnvFile(`
      # Stadia Maps
      STADIA_API_KEY="abc-123-xyz"
      OTHER='hello world'
      PLAIN=42
    `);
    expect(env).toEqual({
      STADIA_API_KEY: "abc-123-xyz",
      OTHER: "hello world",
      PLAIN: "42",
    });
  });
});

describe("parseMapBlock & serializeMapBlock", () => {
  it("parses defaults for an empty block", () => {
    expect(parseMapBlock("")).toEqual({
      navigate: "auto",
      height: 420,
      places: {},
    });
  });

  it("round-trips top-level navigate, height, and places with overrides", () => {
    const yaml = [
      "navigate: pedestrian",
      "height: 500",
      "places:",
      "  Powell's Books:",
      "    lat: 45.5231",
      "    lon: -122.6813",
      "  Voodoo Doughnut:",
      "    lat: 45.5226",
      "    lon: -122.6731",
      "    navigate: false",
    ].join("\n");

    const parsed = parseMapBlock(yaml);
    expect(parsed.navigate).toBe("pedestrian");
    expect(parsed.height).toBe(500);
    expect(parsed.places["Powell's Books"]).toEqual({
      name: "Powell's Books",
      lat: 45.5231,
      lon: -122.6813,
    });
    expect(parsed.places["Voodoo Doughnut"]).toEqual({
      name: "Voodoo Doughnut",
      lat: 45.5226,
      lon: -122.6731,
      navigate: "none",
    });

    expect(serializeMapBlock(parsed)).toBe(yaml);
  });

  it("handles quoted place names with colons", () => {
    const config = parseMapBlock("");
    config.places["Cafe: Downtown"] = {
      name: "Cafe: Downtown",
      lat: 45.52,
      lon: -122.67,
    };
    const serialized = serializeMapBlock(config);
    expect(serialized).toContain('"Cafe: Downtown":');
    const reparsed = parseMapBlock(serialized);
    expect(reparsed.places["Cafe: Downtown"]).toEqual({
      name: "Cafe: Downtown",
      lat: 45.52,
      lon: -122.67,
    });
  });
});

describe("upsertPlaceInNote & hasMapBlock", () => {
  it("detects presence of ```map block", () => {
    expect(hasMapBlock("Just a note")).toBe(false);
    expect(hasMapBlock("# Trip\n```map\n```")).toBe(true);
  });

  it("inserts a place into an empty ```map block", () => {
    const note = "# Portland\n\n```map\n```\n\n1. @[Powell's Books]";
    const updated = upsertPlaceInNote(note, {
      name: "Powell's Books",
      lat: 45.5231,
      lon: -122.6813,
    });
    expect(updated).toContain("Powell's Books:");
    expect(updated).toContain("lat: 45.5231");
    expect(updated).toContain("lon: -122.6813");
  });
});

describe("extractMapView", () => {
  const config = parseMapBlock(`
places:
  Portland Airport:
    lat: 45.5898
    lon: -122.5951
  Powell's Books:
    lat: 45.5231
    lon: -122.6813
  Screen Door:
    lat: 45.5231
    lon: -122.6416
  Oregon Zoo:
    lat: 45.5101
    lon: -122.716
  Unused Place:
    lat: 45.0
    lon: -122.0
`);

  it("extracts pins from prose and routes from contiguous ordered lists", () => {
    const note = `
# Portland Trip

\`\`\`map
places:
  Unused Place:
    lat: 45.0
    lon: -122.0
\`\`\`

## Day 1
1. Land at @[Portland Airport]
2. Visit @[Powell's Books] then dinner at @[Screen Door]

## Ideas
- Maybe @[Oregon Zoo]

Also heard @[Unused Place] is nice.
`;

    const view = extractMapView(note, config);
    expect(view.pins.map((p) => p.name)).toEqual([
      "Portland Airport",
      "Powell's Books",
      "Screen Door",
      "Oregon Zoo",
      "Unused Place",
    ]);
    expect(view.routes).toHaveLength(1);
    expect(view.routes[0].places.map((p) => p.name)).toEqual([
      "Portland Airport",
      "Powell's Books",
      "Screen Door",
    ]);
    expect(view.routes[0].colorIndex).toBe(0);
    expect(view.pinColorIndex["Portland Airport"]).toBe(0);
    expect(view.pinColorIndex["Oregon Zoo"]).toBe(1);
    expect(view.pinColorIndex["Unused Place"]).toBeUndefined();
  });

  it("falls back to all YAML places when prose has zero mentions", () => {
    const note = "# Just a map\n```map\n```\nNo mentions yet.";
    const view = extractMapView(note, config);
    expect(view.pins).toHaveLength(5);
    expect(view.routes).toHaveLength(0);
  });

  it("supports @[Place|Display Name] alias syntax", () => {
    const note = `
\`\`\`map
\`\`\`
1. Start at @[Portland Airport|PDX]
2. End at @[Screen Door | Best Chicken]
`;
    const view = extractMapView(note, config);
    expect(view.pins.map((p) => p.name)).toEqual(["PDX", "Best Chicken"]);
    expect(view.routes).toHaveLength(1);
    expect(view.routes[0].places.map((p) => p.name)).toEqual([
      "PDX",
      "Best Chicken",
    ]);
    expect(view.pinColorIndex["PDX"]).toBe(0);
    expect(view.pinColorIndex["Best Chicken"]).toBe(0);
  });

  it("filters pins and routes to focusRange while preserving list colors", () => {
    const note = [
      "```map",
      "```",
      "",
      "1. Land at @[Portland Airport]",
      "2. Visit @[Powell's Books]",
      "",
      "1. Dinner at @[Screen Door]",
      "2. Walk to @[Oregon Zoo]",
    ].join("\n");

    const focusRange = findFocusedBlockRange(note, 6);
    expect(focusRange).toEqual({ startLine: 6, endLine: 7 });

    const view = extractMapView(note, config, { focusRange });
    expect(view.pins.map((p) => p.name)).toEqual(["Screen Door", "Oregon Zoo"]);
    expect(view.routes).toHaveLength(1);
    expect(view.routes[0].colorIndex).toBe(1);
    expect(view.pinColorIndex["Screen Door"]).toBe(1);
  });

  it("finds mentions overlapping a cursor or selection range", () => {
    const note = "Visit @[Powell's Books|Powell's] then @[Screen Door].";
    const startOfFirst = note.indexOf("@[Powell");
    const insideFirst = startOfFirst + 10;
    const m1 = findMentionsInRange(note, insideFirst, insideFirst);
    expect(m1).toHaveLength(1);
    expect(m1[0].target).toBe("Powell's Books");
    expect(m1[0].label).toBe("Powell's");

    const mBoth = findMentionsInRange(note, startOfFirst, note.length);
    expect(mBoth.map((m) => m.target)).toEqual([
      "Powell's Books",
      "Screen Door",
    ]);
  });

  it("returns null focusRange on blank lines or inside code fences", () => {
    const note = "```map\nplaces:\n```\n\nHello @[Screen Door]";
    expect(findFocusedBlockRange(note, 1)).toBeNull();
    expect(findFocusedBlockRange(note, 3)).toBeNull();
    expect(findFocusedBlockRange(note, 4)).toEqual({ startLine: 4, endLine: 4 });
  });
});

describe("resolveLegMode & helpers", () => {
  it("prefers per-place navigate over block default", () => {
    const p1 = { name: "A", lat: 0, lon: 0, navigate: "none" as const };
    const p2 = { name: "B", lat: 0, lon: 0 };
    expect(resolveLegMode(p1, "auto")).toBe("none");
    expect(resolveLegMode(p2, "pedestrian")).toBe("pedestrian");
  });

  it("computes average center", () => {
    expect(computePlacesCenter([])).toBeNull();
    expect(
      computePlacesCenter([
        { name: "A", lat: 40, lon: -120 },
        { name: "B", lat: 50, lon: -100 },
      ]),
    ).toEqual({ lat: 45, lon: -110 });
  });

  it("decodes precision-6 polyline to [lon, lat] pairs", () => {
    // Encode [45.5231, -122.6813] -> [45.5226, -122.6731] in precision 6
    const encodeSigned = (num: number): string => {
      let s = num < 0 ? ~(num << 1) : num << 1;
      let out = "";
      while (s >= 0x20) {
        out += String.fromCharCode((0x20 | (s & 0x1f)) + 63);
        s >>= 5;
      }
      out += String.fromCharCode(s + 63);
      return out;
    };
    const encoded =
      encodeSigned(45523100) +
      encodeSigned(-122681300) +
      encodeSigned(-500) +
      encodeSigned(8200);

    const decoded = decodePolyline6(encoded);
    expect(decoded).toHaveLength(2);
    expect(decoded[0][0]).toBeCloseTo(-122.6813, 5);
    expect(decoded[0][1]).toBeCloseTo(45.5231, 5);
    expect(decoded[1][0]).toBeCloseTo(-122.6731, 5);
    expect(decoded[1][1]).toBeCloseTo(45.5226, 5);
  });
});
