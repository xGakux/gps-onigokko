import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import netlify from "@netlify/vite-plugin";

const useNetlifyPlugin =
  !process.env.RENDER && process.env.DISABLE_NETLIFY_PLUGIN !== "true";

export default defineConfig({
  plugins: [
    react(),
    ...(useNetlifyPlugin
      ? [
          netlify({
            edgeFunctions: { enabled: false },
            blobs: { enabled: false },
            images: { enabled: false },
            aiGateway: { enabled: false },
            server: { enabled: false },
          }),
        ]
      : []),
  ],
  server: {
    host: true,
    port: 5179,
    strictPort: true,
  },
});
