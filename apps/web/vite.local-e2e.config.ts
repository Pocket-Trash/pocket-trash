import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      {
        find: "@/lib/catalog-copy",
        replacement: fileURLToPath(
          new URL("./e2e/local/src/catalog-copy.ts", import.meta.url),
        ),
      },
      {
        // directory-search imports the search server function relatively.
        find: /^(?:\.\/search|@\/lib\/search)$/u,
        replacement: fileURLToPath(
          new URL("./e2e/local/src/search.ts", import.meta.url),
        ),
      },
      {
        find: "@/components/app-shell",
        replacement: fileURLToPath(
          new URL("./e2e/local/src/app-shell.tsx", import.meta.url),
        ),
      },
      {
        find: "@/providers/locale-provider",
        replacement: fileURLToPath(
          new URL("./e2e/local/src/locale-provider.ts", import.meta.url),
        ),
      },
      {
        find: "@",
        replacement: fileURLToPath(new URL("./src", import.meta.url)),
      },
    ],
  },
  root: fileURLToPath(new URL("./e2e/local", import.meta.url)),
  server: {
    host: "127.0.0.1",
    port: 4178,
    strictPort: true,
  },
});
