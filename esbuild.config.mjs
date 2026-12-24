import esbuild from "esbuild";
import fs from "fs";
import path from "path";
import process from "process";

const prod = process.argv[2] === "production";

const maplibreWorkerPlugin = {
  name: "maplibre-worker",
  setup(build) {
    build.onResolve({ filter: /^virtual:maplibre-worker$/ }, () => ({
      path: "virtual:maplibre-worker",
      namespace: "maplibre-worker",
    }));
    build.onLoad({ filter: /.*/, namespace: "maplibre-worker" }, () => ({
      contents: fs.readFileSync(
        path.resolve("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"),
        "utf8",
      ),
      loader: "text",
    }));
  },
};

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  plugins: [maplibreWorkerPlugin],
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: prod,
});

if (prod) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
