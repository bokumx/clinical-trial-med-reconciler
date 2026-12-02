import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Uses repo name path automatically in GitHub Actions, and relative './' locally
  base: process.env.VITE_BASE_PATH || "./",
});
