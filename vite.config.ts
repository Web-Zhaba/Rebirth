import { fileURLToPath } from "node:url";
import Icons from "unplugin-icons/vite";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// Portal SDKs loaded by a script tag in index.html rather than by their adapter: CrazyGames' QA tool reports the SDK
// missing unless the tag is there (src/platform/crazygames.ts waits for the async script).
const HEAD_SDK: Record<string, string> = {
  crazygames: "https://sdk.crazygames.com/crazygames-sdk-v3.js",
  y8: "https://cdn.y8.com/minimal-sdk/2-0/y8.min.js",
};

function portalSdkTag(mode: string): Plugin {
  return {
    name: "portal-sdk-tag",
    transformIndexHtml: () => (HEAD_SDK[mode] ? [{ tag: "script", attrs: { id: `${mode}-sdk`, async: true, src: HEAD_SDK[mode] }, injectTo: "head-prepend" }] : []),
  };
}

// The licensed geographic database is distributed separately, in its exact audited bytes.
function officialCorridorData(): Plugin {
  return {
    name: "official-corridor-data",
    apply: "build",
    generateBundle() {
      for (const name of ["lakes.v1.json", "NOTICE.md"]) {
        const fileName = "data/official-corridors/" + name;
        this.emitFile({ type: "asset", fileName, source: readFileSync(new URL("./" + fileName, import.meta.url)) });
      }
    },
  };
}

// `~icons/<set>/<name>` imports compile to Preact components at build time (only used icons ship). Those virtual
// .jsx modules are outside tsconfig, so esbuild needs the Preact JSX runtime spelled out here.
export default defineConfig(({ mode }) => ({
  // Relative asset paths: portals serve the game from a subfolder inside their iframe.
  base: "./",
  // The regional pilot is a separate standalone edition, never an ambient change to existing saves.
  resolve: mode === "swiss-pilot" ? { alias: [{ find: "./regionalPayload", replacement: fileURLToPath(new URL("./src/world/relief/swissPayload.ts", import.meta.url)) }] } : undefined,
  // Per-portal settings: `vite build --mode <portal>` reads `env/.env.<portal>`.
  cacheDir: mode === "swiss-pilot" ? "node_modules/.vite-swiss-pilot" : undefined,
  envDir: "env",
  // One release number on every portal; release-please bumps it in package.json.
  define: { __APP_VERSION__: JSON.stringify(version), ...(mode === "swiss-pilot" ? { "import.meta.env.VITE_PLATFORM": JSON.stringify("standalone") } : {}) },
  plugins: [Icons({ compiler: "jsx", jsx: "preact" }), portalSdkTag(mode === "crazygames-full" ? "crazygames" : mode), officialCorridorData()],
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  // Agent worktrees under .claude/ hold other copies of src/; perf/bench/ measures instead of asserting and runs on its
  // own (`npx vitest run --config vitest.perf.config.ts`), so it stays out of the suite.
  // Workers are reused across test files: the suite is pure logic with no module-mock games, so isolation buys nothing.
  test: { exclude: ["**/node_modules/**", ".claude/**", "perf/**"], isolate: false },
}));
