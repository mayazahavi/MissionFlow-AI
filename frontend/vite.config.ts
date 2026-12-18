import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type PluginOption } from "vite";

export default defineConfig(({ mode }) => {
  const plugins: PluginOption[] = [react(), tailwindcss()];
  if (mode === "render") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    const supplied = env.VITE_API_BASE_URL ?? "";
    if (!URL.canParse(supplied)) {
      throw new Error("Render builds require the exact HTTPS API origin and /api/v1 path.");
    }
    const api = new URL(supplied);
    if (
      api.protocol !== "https:" || api.username || api.password || api.port ||
      !api.hostname.endsWith(".onrender.com") || api.pathname !== "/api/v1" ||
      api.search || api.hash
    ) {
      throw new Error("Render builds require the exact HTTPS API origin and /api/v1 path.");
    }
    plugins.push({
      name: "missionflow-render-csp",
      transformIndexHtml: () => [{
        tag: "meta",
        attrs: {
          "http-equiv": "Content-Security-Policy",
          content: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' ${api.origin}; object-src 'none'; base-uri 'self'; form-action 'self'`,
        },
        injectTo: "head-prepend",
      }],
    });
  }
  return {
    plugins,
    server: {
      port: 5173,
      proxy: { "/api": process.env.MISSIONFLOW_DEV_API ?? "http://127.0.0.1:8000" },
    },
    preview: { port: 4173 },
  };
});

