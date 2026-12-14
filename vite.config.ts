import { defineConfig, loadEnv, normalizePath } from "vite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const privateDirs = ["docs", "technical-docs", "backend", "contracts", ".work", ".agents", "delivery"].map(
  (name) => normalizePath(resolve(name)) + "/**",
);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    define: {
      "import.meta.env.ALIQUOT_HERO_CLIP": JSON.stringify(
        existsSync(resolve("public/assets/aliquot-hero-loop.mp4")) ? "/assets/aliquot-hero-loop.mp4" : "",
      ),
    },
    server: {
      host: "127.0.0.1",
      port: 5188,
      strictPort: true,
      fs: {
        deny: [".env", ".env.*", "**/.git/**", "**/*.{crt,pem}", ...privateDirs],
      },
      proxy: {
        "/api/aliquot": {
          target: env.ALIQUOT_API_URL || "http://localhost:3001",
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/aliquot/, ""),
        },
      },
    },
  };
});
