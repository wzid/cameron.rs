import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [sveltekit(), tailwindcss()],
  build: {
    // Inline the main (sans) font into the page's CSS so first paint needs no extra request.
    assetsInlineLimit: (file) => (file.endsWith("/fonts/sans.woff2") ? true : undefined),
  },
});
