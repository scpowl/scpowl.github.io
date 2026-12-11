#!/usr/bin/env node
// Japanese Creative Commons Archive CLI
// 検索 REST API（Cloudflare Worker）を叩く薄いラッパー。依存なし、Node 18+。

// TODO(親): デプロイ後に実 URL（https://jcca-archive-api.<account-subdomain>.workers.dev）へ差し替える。
// 環境変数 JCCA_API_BASE でも上書きできる。
const DEFAULT_API_BASE = "https://jcca-archive-api.YOUR-ACCOUNT-SUBDOMAIN.workers.dev";
const API_BASE = (process.env.JCCA_API_BASE || DEFAULT_API_BASE).replace(/\/$/, "");

const HELP = `jcca — Japanese Creative Commons Archive CLI

Usage:
  jcca search [--q <keyword>] [--genre <GENRE_ID>] [--license CC_BY|CC0] [--limit <1-100>] [--json]
  jcca genres [--json]
  jcca photo <id> [--json]
  jcca --help

Options:
  --q <keyword>     Keyword matched against title, description and tags (Japanese OK)
  --genre <id>      Genre ID (see: jcca genres)
  --license <id>    CC_BY or CC0
  --limit <n>       Max results (default 20, max 100)
  --json            Print raw JSON

Environment:
  JCCA_API_BASE     API base URL (default: ${DEFAULT_API_BASE})

When using a photo, copy its attribution_text verbatim as the credit line
(required for CC BY, recommended for CC0).
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`option --${key} requires a value`);
      }
      args[key] = value;
      i++;
    } else args._.push(a);
  }
  return args;
}

async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(`API error ${res.status}: ${body?.message || res.statusText}`);
  }
  return body;
}

function printPhoto(p) {
  console.log(`${p.title} [${p.license}] id=${p.id}`);
  console.log(`  image: ${p.image_url}`);
  console.log(`  credit: ${p.attribution_text}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];

  if (args.help || !command) {
    console.log(HELP);
    return;
  }

  if (command === "search") {
    const params = new URLSearchParams();
    if (args.q) params.set("q", args.q);
    if (args.genre) params.set("genre", args.genre);
    if (args.license) params.set("license", args.license);
    if (args.limit) params.set("limit", args.limit);
    const data = await apiGet(`/api/search?${params}`);
    if (args.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    console.log(`${data.total} photos matched, showing ${data.count}:`);
    for (const p of data.results) printPhoto(p);
    return;
  }

  if (command === "genres") {
    const data = await apiGet("/api/genres");
    if (args.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    console.log(`total: ${data.total_photos} photos`);
    for (const g of data.genres) console.log(`${g.id}\t${g.label}\t${g.count}`);
    return;
  }

  if (command === "photo") {
    const id = args._[1];
    if (!id) throw new Error("usage: jcca photo <id>");
    const data = await apiGet(`/api/photos/${encodeURIComponent(id)}`);
    if (args.json) {
      console.log(JSON.stringify(data, null, 2));
      return;
    }
    printPhoto(data);
    if (data.description) console.log(`  ${data.description}`);
    console.log(`  page: ${data.page_url}`);
    return;
  }

  throw new Error(`unknown command: ${command}\n\n${HELP}`);
}

main().catch((e) => {
  console.error(`error: ${e.message}`);
  process.exit(1);
});
