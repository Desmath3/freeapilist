import { defineConfig } from "astro/config"
import tailwind from "@tailwindcss/vite"
import project from "./src/lib/project.json" with { type: "json" }

export default defineConfig({
  site: project.site,
  trailingSlash: "always",
  devToolbar: { enabled: false },
  vite: {
    plugins: [tailwind()],
    server: {
      fs: {
        // Preserve Vite's defaults when adding the private ingestion directory.
        deny: [
          ".env",
          ".env.*",
          ".dev.vars",
          ".dev.vars.*",
          "**/.wrangler/**",
          "*.{crt,pem,key,p12,pfx,cer,der}",
          ".npmrc",
          ".yarnrc.yml",
          "**/.git/**",
          "**/.private/**",
          "**/.railway/**",
          "**/.superpowers/**",
          "*.sqlite*",
          "*.jsonl",
          "*.csv",
        ],
      },
    },
  },
})
