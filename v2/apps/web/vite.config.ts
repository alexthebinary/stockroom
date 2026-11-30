import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);
const scannerAsset = /^assets\/(?:decoder\.worker-[\w-]+\.js|zxing_reader-[\w-]+\.wasm)$/;

export default defineConfig((): UserConfig => {
  const shell = new Set(["index.html"]);

  const webAssets: Plugin = {
    name: "profitindex-web-assets",
    apply: "build",
    generateBundle(_output, bundle) {
      const addEntry = (name: string) => {
        const chunk = bundle[name];
        if (chunk?.type !== "chunk" || shell.has(name)) return;
        shell.add(name);
        for (const css of chunk.viteMetadata?.importedCss ?? []) shell.add(css);
        for (const asset of chunk.viteMetadata?.importedAssets ?? []) {
          if (asset.endsWith(".woff2")) shell.add(asset);
        }
        for (const dependency of chunk.imports) addEntry(dependency);
      };
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && item.isEntry) addEntry(item.fileName);
      }
    },
    async writeBundle({ dir }) {
      if (!dir) return;
      const files = await readdir(dir, { recursive: true, withFileTypes: true });
      await Promise.all(files.filter((file) => file.isFile() && /\.(css|html|js|svg|wasm)$/.test(file.name)).map(async (file) => {
        const path = join(file.parentPath, file.name);
        const raw = await readFile(path);
        if (raw.byteLength < 1024) return;
        const [br, gz] = await Promise.all([
          brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
          gzipAsync(raw, { level: 9 }),
        ]);
        await Promise.all([writeFile(`${path}.br`, br), writeFile(`${path}.gz`, gz)]);
      }));
    },
  };

  return {
    // Named in every feedback report: the deploy passes its commit, else the build time.
    define: { __APP_BUILD__: JSON.stringify(process.env.VITE_APP_VERSION || new Date().toISOString().slice(0, 16).replace("T", " ")) },
    plugins: [
      react(),
      webAssets,
      VitePWA({
        registerType: "autoUpdate",
        // The manifest is fetched with cookies, so turning on a Cloudflare Access
        // login in front of the app later does not break "Add to Home Screen".
        useCredentials: true,
        includeAssets: ["icon.svg", "logo.svg", "apple-touch-icon.png"],
        manifest: {
          name: "Profit.Doctor",
          short_name: "Profit.Doctor",
          description: "Receive, bill and pay for stock — from the dock to the books.",
          theme_color: "#111210",
          background_color: "#fafaf7",
          display: "standalone",
          orientation: "portrait",
          start_url: "/",
          icons: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
            { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,woff2,wasm}"],
          manifestTransforms: [async (entries) => ({
            // The decoder stays available if the connection drops before the first scan.
            manifest: entries.filter(({ url }) => shell.has(url) || scannerAsset.test(url)),
            warnings: [],
          })],
          cleanupOutdatedCaches: true,
          navigateFallback: "/index.html",
          navigateFallbackDenylist: [/^\/(?:api|assets)(?:\/|$)/],
          runtimeCaching: [{
            // Cache route chunks as they are used. API responses are always fetched live.
            urlPattern: ({ sameOrigin, url }) => sameOrigin && url.pathname.startsWith("/assets/"),
            handler: "CacheFirst",
            options: {
              cacheName: "profitindex-assets",
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 80, maxAgeSeconds: 30 * 24 * 60 * 60, purgeOnQuotaError: true },
            },
          }],
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          // Group only modules reachable at startup. Shared code reached by
          // lazy routes (for example the label encoder) stays out of the shell.
          codeSplitting: { groups: [{ name: "shell", tags: ["$initial"] }] },
        },
      },
    },
    server: {
      port: 5173,
      host: true,
      proxy: { "/api": "http://localhost:4100" },
    },
    preview: { proxy: { "/api": "http://localhost:4100" } },
  };
});
