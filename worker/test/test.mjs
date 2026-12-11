// Worker 単体テスト。fetch をモックして dist-test の生成物を読み込ませる。
// 実行: node worker/test/test.mjs （先に build_api.py のテスト生成が必要）
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert";

const here = dirname(fileURLToPath(import.meta.url));
const distTest = join(here, "..", "..", "dist-test");

const files = {
  "https://scpowl.github.io/api/search-index.json": readFileSync(join(distTest, "api/search-index.json"), "utf8"),
  "https://scpowl.github.io/api/catalog.json": readFileSync(join(distTest, "api/catalog.json"), "utf8"),
};
globalThis.fetch = async (url) => {
  const body = files[String(url)];
  if (!body) return new Response("not found", { status: 404 });
  return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
};

const { handleRequest } = await import("../src/index.js");
const BASE = "https://jcca-archive-api.example.workers.dev";
let passed = 0;
function ok(name, cond) {
  assert(cond, name);
  passed++;
  console.log(`ok - ${name}`);
}

// GET /
let res = await handleRequest(new Request(`${BASE}/`));
let body = await res.json();
ok("GET / returns endpoints", res.status === 200 && body.endpoints.mcp.includes("/mcp"));
ok("CORS header present", res.headers.get("Access-Control-Allow-Origin") === "*");

// OPTIONS
res = await handleRequest(new Request(`${BASE}/api/search`, { method: "OPTIONS" }));
ok("OPTIONS returns 204", res.status === 204);

// GET /api/search?q=階段
res = await handleRequest(new Request(`${BASE}/api/search?q=${encodeURIComponent("階段")}&limit=5`));
body = await res.json();
ok("search q=階段 returns results", body.total > 0 && body.count === 5 && body.results.length === 5);
ok("search results include attribution_text", body.results.every((p) => p.attribution_text && p.image_url));

// genre + license filter
res = await handleRequest(new Request(`${BASE}/api/search?genre=STAIRS&license=CC0&limit=100`));
body = await res.json();
ok(
  "search genre+license filter",
  body.total > 0 && body.results.every((p) => p.genres.includes("STAIRS") && p.license === "CC0"),
);

// limit clamp
res = await handleRequest(new Request(`${BASE}/api/search?limit=9999`));
body = await res.json();
ok("limit clamped to 100", body.limit === 100 && body.count === 100);

// GET /api/genres
res = await handleRequest(new Request(`${BASE}/api/genres`));
body = await res.json();
ok("genres list", body.total_photos > 0 && body.genres.length > 0 && body.genres[0].count > 0);

// GET /api/photos/{id} and 404
const someId = body.genres && (await (await handleRequest(new Request(`${BASE}/api/search?limit=1`))).json()).results[0].id;
res = await handleRequest(new Request(`${BASE}/api/photos/${someId}`));
body = await res.json();
ok("get photo by id", res.status === 200 && String(body.id) === String(someId));
res = await handleRequest(new Request(`${BASE}/api/photos/does-not-exist`));
ok("get photo 404", res.status === 404);

// GET /openapi.json
res = await handleRequest(new Request(`${BASE}/openapi.json`));
body = await res.json();
ok("openapi spec", body.openapi === "3.1.0" && body.paths["/api/search"] && body.paths["/api/photos/{id}"]);

// MCP initialize
const mcp = (payload) =>
  handleRequest(
    new Request(`${BASE}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),
  );

res = await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
body = await res.json();
ok("mcp initialize", body.result.serverInfo.name === "jcca-archive-api" && body.result.capabilities.tools);

// notifications/initialized -> 202
res = await mcp({ jsonrpc: "2.0", method: "notifications/initialized" });
ok("mcp notification returns 202", res.status === 202);

// tools/list
res = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" });
body = await res.json();
ok(
  "mcp tools/list",
  body.result.tools.map((t) => t.name).join(",") === "list_genres,search_photos,get_photo",
);

// tools/call search_photos
res = await mcp({
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: { name: "search_photos", arguments: { q: "階段", limit: 3 } },
});
body = await res.json();
const toolResult = JSON.parse(body.result.content[0].text);
ok("mcp tools/call search_photos", body.result.isError === false && toolResult.count === 3 && toolResult.results[0].attribution_text);

// tools/call get_photo not found -> isError
res = await mcp({
  jsonrpc: "2.0",
  id: 4,
  method: "tools/call",
  params: { name: "get_photo", arguments: { id: "nope" } },
});
body = await res.json();
ok("mcp tools/call error isError", body.result.isError === true);

// ping / unknown method / GET /mcp
res = await mcp({ jsonrpc: "2.0", id: 5, method: "ping" });
body = await res.json();
ok("mcp ping", body.result !== undefined);
res = await mcp({ jsonrpc: "2.0", id: 6, method: "no/such" });
body = await res.json();
ok("mcp unknown method error", body.error.code === -32601);
res = await handleRequest(new Request(`${BASE}/mcp`));
ok("GET /mcp returns 405", res.status === 405);

console.log(`\nall ${passed} tests passed`);
