import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
let project = "";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: "grade-project",
    apply: "build",
    configResolved(config) {
      project = config.env.VITE_FIREBASE_PROJECT_ID || "";
    },
    generateBundle() {
      this.emitFile({ type:"asset", fileName:"grade-project.json", source:JSON.stringify({ project }) });
    },
  }],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    // Firebase SDK 는 단일 벤더 청크로 불가피하게 큼(gzip ~167KB). 경고 임계값만 상향.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        // Split large vendors so no single chunk trips the 500kB warning
        // and repeat visits cache framework/markdown/supabase separately.
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          firebase: ["firebase/app", "firebase/auth", "firebase/firestore"],
          markdown: ["react-markdown", "remark-gfm", "rehype-sanitize"],
        },
      },
    },
  },
});
