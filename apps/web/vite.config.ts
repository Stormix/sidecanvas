import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import {
  API_PREFIX,
  ASSETS_URL_PREFIX,
  DEFAULT_PORT,
  ENV,
  HOST,
  REPO_FILES_PREFIX,
  SYNC_PATH,
  VITE_DEV_PORT,
  WEB_BUNDLE_DIR,
} from "@sidecanvas/shared/constants";

const boardTarget = `http://${HOST}:${process.env[ENV.port] ?? DEFAULT_PORT}`;
const proxyToBoard = { target: boardTarget, changeOrigin: true };

export default defineConfig({
  root: "src",
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  optimizeDeps: { exclude: ["@tldraw/assets"] },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    assetsDir: WEB_BUNDLE_DIR,
    target: "es2023",
  },
  server: {
    host: "localhost",
    port: VITE_DEV_PORT,
    strictPort: true,
    proxy: {
      [SYNC_PATH]: { ...proxyToBoard, ws: true },
      [`${API_PREFIX}/`]: proxyToBoard,
      [ASSETS_URL_PREFIX]: proxyToBoard,
      [REPO_FILES_PREFIX]: proxyToBoard,
    },
  },
});
