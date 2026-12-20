import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
export default defineConfig({
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/backups/**", "**/releases/**", "**/test-results/**", "**/config/**"] } },
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
