import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The library bundle: ESM only, React and Three.js stay peer dependencies. Styles ship as
// plain CSS files (copied by scripts/copy-assets.mjs), never injected by JS. Three entries
// share their common code (the composer, its cache and the registered art) in chunks, so an
// app that imports two of them still has one registry.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: { index: "src/index.ts", avatar3d: "src/avatar3d/index.js", "avatar3d-three": "src/avatar3d/three.js" },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
    rollupOptions: {
      external: ["react", "react-dom", "react/jsx-runtime", "three"],
      output: { chunkFileNames: "chunks/[name]-[hash].js" },
    },
  },
});
