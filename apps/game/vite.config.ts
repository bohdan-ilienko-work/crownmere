import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  resolve: { alias: { "@crownmere/localized": decodeURIComponent(new URL("./src/locales", import.meta.url).pathname) } },
  plugins: [react()],
});
