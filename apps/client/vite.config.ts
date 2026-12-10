import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type ConfigEnv } from "vite";
import { siteAIProxy } from "./config/aiProxy";
import { readAppBuildInfo } from "./config/appBuildInfo";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";
import monacoEditorPlugin from "vite-plugin-monaco-editor-esm";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/

function readBuildTarget() {
  const target = process.env.BUILD_TARGET ?? "web";
  if (!["web", "desktop", "utools"].includes(target)) {
    throw new Error(`Invalid BUILD_TARGET: ${target}`);
  }
  return target;
}

const configForTarget = ({ mode, command }: ConfigEnv, target: string) => ({
  define: {
    __BUILD_TARGET__: JSON.stringify(target),
    __APP_BUILD_INFO__: JSON.stringify(readAppBuildInfo(process.env, command)),
  },
  build: { outDir: target === "web" ? "dist" : `dist-${target}` },
  cacheDir: process.env.VITE_CACHE_DIR || "node_modules/.vite",
  optimizeDeps: {
    exclude: ["@wasm-fmt/clang-format"],
    include: [
      "vanilla-jsoneditor-cn",
      "quicktype-core",
      "jsonrepair",
      "jsonpath-rfc9535",
      "js-yaml",
      "@iarna/toml",
      "xml-js",
      "sql-formatter",
      "prettier/standalone",
      "prettier/plugins/yaml",
      "prettier/plugins/markdown",
      "prettier/plugins/babel",
      "prettier/plugins/estree",
    ],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@platform-target": fileURLToPath(
        new URL(`./src/platform/targets/${target}.ts`, import.meta.url),
      ),
    },
  },
  worker: { format: "es", plugins: () => [nodePolyfills()] },
  server: {
    ...(target === "desktop" && {
      host: "127.0.0.1",
      port: 1420,
      strictPort: true,
    }),
    watch: {
      ignored: [
        "**/artifacts/**",
        "**/src-tauri/**",
        "**/dist-desktop/**",
        "**/dist-utools/**",
        "**/tests/**",
        "**/scripts/**",
        "**/*.test.*",
        "**/docs/redesign/**",
        "**/tests/**",
        "**/scripts/**",
        "**/*.test.*",
        "**/.pnpm-store/**",
      ],
    },
    ...(target !== "desktop" && { host: "0.0.0.0", port: 13300 }),
  },
  css: {
    preprocessorOptions: {
      scss: {
        api: "modern-compiler", // or 'modern'
      },
    },
  },
  base: "./",
  plugins: [
    ...(command === "serve" && target === "web"
      ? [
          siteAIProxy(
            loadEnv(
              mode,
              fileURLToPath(new URL("../../", import.meta.url)),
              "OPENAI_",
            ),
          ),
        ]
      : []),
    {
      name: "utools-manifests",
      apply: "build",
      generateBundle() {
        if (target !== "utools") return;
        for (const fileName of ["plugin.json", "plugin-dev.json"]) {
          const source = readFileSync(
            new URL(`../utools/${fileName}`, import.meta.url),
          );
          this.emitFile({ type: "asset", fileName, source });
        }
      },
    },
    tailwindcss(),
    react(),
    tsconfigPaths(),
    monacoEditorPlugin({
      languageWorkers: [
        "editorWorkerService",
        "json",
        "typescript",
        "css",
        "html",
      ],
    }),
    nodePolyfills(),
    VitePWA({
      disable: target !== "web",
      registerType: "prompt",
      strategies: "generateSW",
      // public 目录中的静态资源已由 globPatterns 收集，避免与 manifest 图标重复。
      includeManifestIcons: false,
      workbox: {
        // Monaco 主包较大；完整预缓存可确保所有本地工具首次断网也可使用。
        maximumFileSizeToCacheInBytes: 16 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,ico,png,svg,wasm}"],
        cleanupOutdatedCaches: true,
        skipWaiting: false,
        clientsClaim: false,
      },
      devOptions: {
        enabled: false, // 在开发环境中禁用 PWA
        type: "module",
      },
      manifest: {
        name: "Datamorph - 数据处理工作台",
        short_name: "Datamorph",
        description:
          "一源万构，形随需变。自动识别 JSON、YAML、TOML、XML 等主流数据格式，随需编辑与转换。",
        id: "./",
        lang: "zh-CN",
        background_color: "#f4f4f5",
        display: "standalone",
        scope: "./",
        start_url: "./",
        theme_color: "#f4f4f5",
        categories: ["productivity", "developer", "utilities"],
        handle_links: "auto",
        icons: [
          {
            src: "pwa-64x64.png",
            sizes: "64x64",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "maskable-icon-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "maskable",
          },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        shortcuts: [
          {
            name: "格式化 JSON",
            short_name: "格式化",
            description: "快速格式化 JSON 数据",
            url: "./",
            icons: [
              {
                src: "pwa-192x192.png",
                sizes: "192x192",
                type: "image/png",
              },
            ],
          },
        ],
      },
    }),
  ],
});

export default defineConfig((env) => configForTarget(env, readBuildTarget()));
