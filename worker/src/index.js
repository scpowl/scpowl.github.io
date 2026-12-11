// Japanese Creative Commons Archive — AI エージェント向け API
// 検索 REST API + OpenAPI + リモート MCP (Streamable HTTP) を 1 つの Worker で公開する。
// データ源は GitHub Pages の静的 JSON（api/search-index.json / api/catalog.json）。

// ===== 設定欄 =====
const SITE_URL = "https://scpowl.github.io";
const SEARCH_INDEX_URL = `${SITE_URL}/api/search-index.json`;
const CATALOG_URL = `${SITE_URL}/api/catalog.json`;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 時間
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const SERVER_INFO = { name: "jcca-archive-api", version: "1.0.0" };
// IPごとのレート制限（荒らし対策）。isolate単位のメモリ内カウントのため
// 厳密な全体集計ではないが、単一IPからの大量アクセスは十分に抑えられる。
const RATE_LIMIT_PER_MINUTE = 60;
const RATE_LIMIT_PER_HOUR = 600;
// ===== 設定欄ここまで =====

const rateBuckets = new Map(); // ip -> { minuteStart, minuteCount, hourStart, hourCount }

function checkRateLimit(ip) {
  const now = Date.now();
  let b = rateBuckets.get(ip);
  if (!b) {
    b = { minuteStart: now, minuteCount: 0, hourStart: now, hourCount: 0 };
    rateBuckets.set(ip, b);
  }
  if (now - b.minuteStart >= 60_000) { b.minuteStart = now; b.minuteCount = 0; }
  if (now - b.hourStart >= 3_600_000) { b.hourStart = now; b.hourCount = 0; }
  b.minuteCount += 1;
  b.hourCount += 1;
  if (b.minuteCount > RATE_LIMIT_PER_MINUTE) {
    return Math.ceil((b.minuteStart + 60_000 - now) / 1000);
  }
  if (b.hourCount > RATE_LIMIT_PER_HOUR) {
    return Math.ceil((b.hourStart + 3_600_000 - now) / 1000);
  }
  // 古いエントリの掃除（メモリ肥大防止）
  if (rateBuckets.size > 10_000) {
    for (const [k, v] of rateBuckets) {
      if (now - v.hourStart >= 3_600_000) rateBuckets.delete(k);
    }
  }
  return 0;
}

let cache = { fetchedAt: 0, index: null, catalog: null };

async function loadData() {
  const now = Date.now();
  if (cache.index && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache;
  }
  const [indexRes, catalogRes] = await Promise.all([
    fetch(SEARCH_INDEX_URL),
    fetch(CATALOG_URL),
  ]);
  if (!indexRes.ok) throw new Error(`search-index fetch failed: ${indexRes.status}`);
  if (!catalogRes.ok) throw new Error(`catalog fetch failed: ${catalogRes.status}`);
  const indexJson = await indexRes.json();
  const catalog = await catalogRes.json();
  const photos = Array.isArray(indexJson) ? indexJson : indexJson.photos || [];
  cache = { fetchedAt: now, index: photos, catalog };
  return cache;
}

// テスト用: キャッシュを差し替える
export function _setCacheForTest(photos, catalog) {
  cache = { fetchedAt: Date.now(), index: photos, catalog };
}

function clampLimit(raw) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

export function searchPhotos(photos, { q = "", genre = "", license = "", limit = DEFAULT_LIMIT } = {}) {
  const terms = String(q || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.toLowerCase());
  const lim = clampLimit(limit);
  const matched = [];
  for (const p of photos) {
    if (genre && !(p.genres || []).includes(genre)) continue;
    if (license && p.license !== license) continue;
    if (terms.length) {
      const haystack = [p.title || "", p.description || "", ...(p.tags || [])]
        .join("\n")
        .toLowerCase();
      if (!terms.every((t) => haystack.includes(t))) continue;
    }
    matched.push(p);
  }
  return { total: matched.length, count: Math.min(matched.length, lim), limit: lim, results: matched.slice(0, lim) };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS_HEADERS },
  });
}

function openApiSpec(origin) {
  const photoSchema = {
    type: "object",
    properties: {
      id: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      genres: { type: "array", items: { type: "string" } },
      license: { type: "string", enum: ["CC_BY", "CC0"] },
      thumb_url: { type: "string", format: "uri" },
      image_url: { type: "string", format: "uri" },
      page_url: { type: "string", format: "uri" },
      attribution_text: {
        type: "string",
        description: "Credit line. Copy verbatim when using the photo (required for CC BY, recommended for CC0).",
      },
    },
  };
  return {
    openapi: "3.1.0",
    info: {
      title: "Japanese Creative Commons Archive API",
      version: SERVER_INFO.version,
      description:
        "Search CC BY / CC0 photos of everyday Japan. Always include each photo's attribution_text verbatim when presenting it (required for CC BY, recommended for CC0).",
    },
    servers: [{ url: origin }],
    paths: {
      "/api/search": {
        get: {
          operationId: "search_photos",
          summary: "Search photos by keyword, genre and license",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" }, description: "Keyword matched against title, description and tags. Space-separated terms are ANDed. Japanese works as-is." },
            { name: "genre", in: "query", schema: { type: "string" }, description: "Genre ID (see /api/genres)." },
            { name: "license", in: "query", schema: { type: "string", enum: ["CC_BY", "CC0"] } },
            { name: "limit", in: "query", schema: { type: "integer", default: DEFAULT_LIMIT, minimum: 1, maximum: MAX_LIMIT } },
          ],
          responses: {
            200: {
              description: "Search results",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      total: { type: "integer" },
                      count: { type: "integer" },
                      limit: { type: "integer" },
                      results: { type: "array", items: photoSchema },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/genres": {
        get: {
          operationId: "list_genres",
          summary: "List genres with photo counts",
          responses: {
            200: {
              description: "Genre list",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      total_photos: { type: "integer" },
                      genres: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            id: { type: "string" },
                            label: { type: "string" },
                            count: { type: "integer" },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/photos/{id}": {
        get: {
          operationId: "get_photo",
          summary: "Get one photo by ID",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "Photo", content: { "application/json": { schema: photoSchema } } },
            404: { description: "Photo not found" },
          },
        },
      },
    },
  };
}

const MCP_TOOLS = [
  {
    name: "list_genres",
    description: "List photo genres with IDs, labels and photo counts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_photos",
    description:
      "Search CC BY / CC0 photos of everyday Japan. q matches title, description and tags (Japanese keywords work as-is; space-separated terms are ANDed). Each result includes attribution_text — copy it verbatim as the credit line when using a photo (required for CC BY, recommended for CC0).",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Keyword(s)" },
        genre: { type: "string", description: "Genre ID from list_genres" },
        license: { type: "string", enum: ["CC_BY", "CC0"] },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_photo",
    description: "Get one photo by its ID, including attribution_text.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Photo ID" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

async function callTool(name, args) {
  const { index, catalog } = await loadData();
  if (name === "list_genres") {
    return {
      total_photos: catalog.total_photos,
      genres: (catalog.genres || []).map(({ id, label, count }) => ({ id, label, count })),
    };
  }
  if (name === "search_photos") {
    return searchPhotos(index, args || {});
  }
  if (name === "get_photo") {
    const photo = index.find((p) => String(p.id) === String(args?.id));
    if (!photo) throw new Error(`photo not found: ${args?.id}`);
    return photo;
  }
  throw new Error(`unknown tool: ${name}`);
}

async function handleMcpMessage(msg) {
  // 通知（id なし）は応答なし
  const isNotification = msg.id === undefined || msg.id === null;
  const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  const replyError = (code, message) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });

  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: msg.params?.protocolVersion || "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions:
          "Search CC BY / CC0 photos of everyday Japan. When presenting a photo, copy its attribution_text verbatim as the credit line (required for CC BY, recommended for CC0).",
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: MCP_TOOLS });
    case "tools/call": {
      try {
        const result = await callTool(msg.params?.name, msg.params?.arguments || {});
        return reply({
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          isError: false,
        });
      } catch (e) {
        return reply({
          content: [{ type: "text", text: String(e.message || e) }],
          isError: true,
        });
      }
    }
    default:
      if (isNotification) return null;
      return replyError(-32601, `method not found: ${msg.method}`);
  }
}

async function handleMcp(request) {
  if (request.method === "GET") {
    return jsonResponse(
      {
        error: "method_not_allowed",
        message: "This MCP endpoint uses Streamable HTTP. Send JSON-RPC 2.0 requests via POST.",
        server: SERVER_INFO,
        tools: MCP_TOOLS.map((t) => t.name),
      },
      405,
    );
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);
  }
  const messages = Array.isArray(body) ? body : [body];
  const responses = [];
  for (const msg of messages) {
    const res = await handleMcpMessage(msg);
    if (res) responses.push(res);
  }
  if (responses.length === 0) {
    // 通知のみ（notifications/initialized 等）は 202
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  return jsonResponse(Array.isArray(body) ? responses : responses[0]);
}

export async function handleRequest(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const retryAfter = checkRateLimit(ip);
  if (retryAfter > 0) {
    return new Response(
      JSON.stringify({ error: "rate_limited", message: "Too many requests. Please retry later.", retry_after_seconds: retryAfter }),
      {
        status: 429,
        headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": String(retryAfter), ...CORS_HEADERS },
      },
    );
  }

  try {
    if (path === "/") {
      return jsonResponse({
        name: "Japanese Creative Commons Archive API",
        description:
          "Search CC BY / CC0 photos of everyday Japan. Copy each photo's attribution_text verbatim when using it.",
        site: SITE_URL,
        endpoints: {
          search: "/api/search?q=&genre=&license=&limit=20",
          genres: "/api/genres",
          photo: "/api/photos/{id}",
          openapi: "/openapi.json",
          mcp: "POST /mcp (Streamable HTTP, tools: list_genres, search_photos, get_photo)",
          llms_txt: `${SITE_URL}/llms.txt`,
        },
      });
    }

    if (path === "/openapi.json") {
      return jsonResponse(openApiSpec(url.origin));
    }

    if (path === "/mcp") {
      return handleMcp(request);
    }

    if (path === "/api/search") {
      const { index } = await loadData();
      return jsonResponse(
        searchPhotos(index, {
          q: url.searchParams.get("q") || "",
          genre: url.searchParams.get("genre") || "",
          license: url.searchParams.get("license") || "",
          limit: url.searchParams.get("limit") || DEFAULT_LIMIT,
        }),
      );
    }

    if (path === "/api/genres") {
      const { catalog } = await loadData();
      return jsonResponse({
        total_photos: catalog.total_photos,
        genres: (catalog.genres || []).map(({ id, label, count }) => ({ id, label, count })),
      });
    }

    const photoMatch = path.match(/^\/api\/photos\/([^/]+)$/);
    if (photoMatch) {
      const { index } = await loadData();
      const photo = index.find((p) => String(p.id) === decodeURIComponent(photoMatch[1]));
      if (!photo) return jsonResponse({ error: "not_found", message: `photo not found: ${photoMatch[1]}` }, 404);
      return jsonResponse(photo);
    }

    return jsonResponse({ error: "not_found", message: `no such route: ${path}` }, 404);
  } catch (e) {
    return jsonResponse({ error: "internal_error", message: String(e.message || e) }, 500);
  }
}

export default {
  fetch(request) {
    return handleRequest(request);
  },
};
