import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import cesium from "vite-plugin-cesium";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createMiddleware } = require("./scripts/place-overpass-proxy.cjs") as { createMiddleware: () => Connect.NextHandleFunction };

function placeOverpassProxy(): Plugin {
  const handler = createMiddleware();
  return { name: "cascade-place-overpass-proxy", configureServer(server) { server.middlewares.use(handler); }, configurePreviewServer(server) { server.middlewares.use(handler); } };
}

// Deployment knobs (defaults keep the original root-served behaviour):
//   CASCADE_BASE=/Cascade/   serve under a sub-path such as a GitHub Pages project site
//   CASCADE_OUT_DIR=...      build output directory (default dist/web)
//   VITE_CASCADE_STATIC=1    public static build: the live OSM import (needs the local proxy) is shown as unavailable,
//                            and the 3D views, Cesium and third-party imagery are left out of the build
const deployBase = process.env.CASCADE_BASE || "/";
const cesiumBase = `${deployBase.endsWith("/") ? deployBase : `${deployBase}/`}cesium/`;

const publicBuild = process.env.VITE_CASCADE_STATIC === "1";

export default defineConfig({
  plugins: [react(), ...(publicBuild ? [] : [cesium()]), placeOverpassProxy(), {
    // The Cesium plugin copies its runtime to `<outDir>/<base>/cesium`, which is only right when the site is served from the
    // domain root. Setting `base` from a plugin that runs AFTER it keeps the plugin at "/" so the files land in
    // `<outDir>/cesium`, which is exactly where a static host serving `<outDir>` at `<base>` expects them.
    name: "cascade-deploy-base",
    config: () => ({ base: deployBase })
  }, {
    name: "cascade-lazy-cesium-runtime",
    transformIndexHtml: {
      order: "post",
      handler(html) { return html.replace(/\s*<script[^>]+\/cesium\/Cesium\.js[^>]*><\/script>/, "").replace(/\s*<link[^>]+\/cesium\/Widgets\/widgets\.css[^>]*>/, ""); }
    }
  }],
  define: { CESIUM_BASE_URL: JSON.stringify(cesiumBase) },
  clearScreen: false,
  build: { outDir: process.env.CASCADE_OUT_DIR || "dist/web" },
  server: { host: "127.0.0.1" },
  preview: { host: "127.0.0.1" }
});
