import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Set by @convex-dev/static-hosting when it builds for a sub-path mount.
  base: process.env.STATIC_HOSTING_BASE_PATH ?? "/",
  build: {
    rollupOptions: {
      output: {
        // @convex-dev/static-hosting marks a file immutable only when its hash holds a digit,
        // "_" or "-". A fixed "-0" suffix makes every hashed file match.
        entryFileNames: "assets/[name]-[hash]-0.js",
        chunkFileNames: "assets/[name]-[hash]-0.js",
        assetFileNames: "assets/[name]-[hash]-0[extname]",
      },
    },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
