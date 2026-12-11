#!/usr/bin/env python3
"""photos_2.json から AI エージェント向けの静的 API ファイル一式を生成する。

生成物:
  api/catalog.json          目録（ジャンル一覧・件数・ライセンス・エンドポイント案内）
  api/genres/{genre_id}.json ジャンルごとの写真リスト（軽量フィールドのみ）
  api/search-index.json     全写真の軽量検索インデックス
  llms.txt                  AI エージェント向けの入口説明

Python 標準ライブラリのみ。GitHub Actions からもそのまま実行できる。
"""

# ===== 設定欄 =====
# リポジトリルートはスクリプト位置（tools/ の親）から求める。
# 別の場所で動かす場合は REPO_ROOT_OVERRIDE にパス文字列を入れる。
REPO_ROOT_OVERRIDE = r""
INPUT_FILENAME = "photos_2.json"

SITE_NAME = "Japanese Creative Commons Archive"
SITE_URL = "https://scpowl.github.io"
SITE_DESCRIPTION = (
    "日本の日常風景を中心とした写真アーカイブ。"
    "全写真が CC BY または CC0 で公開されており、クレジット表記（CC0 は推奨）のもと自由に利用できる。"
)

# Cloudflare Worker（検索 REST API + リモート MCP）のベース URL。
# TODO(親): デプロイ後に実 URL（https://jcca-archive-api.<account-subdomain>.workers.dev）へ差し替える。
WORKER_BASE_URL = "https://jcca-archive-api.scpsyoukai.workers.dev"

LICENSES = {
    "CC_BY": {
        "label": "CC BY 4.0",
        "url": "https://creativecommons.org/licenses/by/4.0/",
        "attribution_required": True,
    },
    "CC0": {
        "label": "CC0 1.0",
        "url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "attribution_required": False,
    },
}
# Flickr NSID → 表示名（2026-12-11 に各プロフィールページで確認）。
# 未登録のNSIDはそのままNSID表記になる。
AUTHOR_NAMES = {
    "194811472@N04": "O T",
    "199972864@N06": "袋の猫",
    "201306292@N07": "All Cat",
    "201427948@N07": "苦労 猫",
}
# ===== 設定欄ここまで =====

import json
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


def repo_root() -> Path:
    if REPO_ROOT_OVERRIDE:
        return Path(REPO_ROOT_OVERRIDE)
    return Path(__file__).resolve().parent.parent


def attribution_text(photo: dict) -> str:
    """そのまま貼れるクレジット文字列を作る。"""
    title = photo.get("title") or "(untitled)"
    page_url = photo.get("flickrPageUrl") or ""
    if photo.get("license") == "CC0":
        return f"{title} (CC0) {page_url}".strip()
    owner = photo.get("owner") or ""
    author = AUTHOR_NAMES.get(owner, owner)
    return f"{title} by {author} (CC BY) {page_url}".strip()


def sanitize_text(text: str, limit: int = 500) -> str:
    """外部由来テキストからHTMLタグ・制御文字を除去し、長さを制限する。"""
    text = re.sub(r"<[^>]*>", " ", text or "")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    return re.sub(r"\s+", " ", text).strip()[:limit]


def normalize_date_taken(raw) -> str | None:
    """dateTaken を YYYY-MM-DD へ正規化する。解釈できなければ None。"""
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})", str(raw or ""))
    if not m:
        return None
    y, mo, d = (int(x) for x in m.groups())
    if not (1 <= mo <= 12 and 1 <= d <= 31):
        return None
    return f"{y:04d}-{mo:02d}-{d:02d}"


def light_record(photo: dict) -> dict:
    """検索・引用に必要な最小フィールドだけに絞ったレコード。"""
    owner = photo.get("owner") or ""
    return {
        "id": photo.get("id"),
        "date_taken": normalize_date_taken(photo.get("dateTaken")),
        "title": sanitize_text(photo.get("title") or "", 200),
        "description": sanitize_text(photo.get("description") or ""),
        "author": AUTHOR_NAMES.get(owner, owner),
        "tags": photo.get("tags") or [],
        "genres": photo.get("genres") or ([photo["genre"]] if photo.get("genre") else []),
        "license": photo.get("license"),
        "thumb_url": photo.get("thumbUrl"),
        "image_url": photo.get("largeUrl"),
        "page_url": photo.get("flickrPageUrl"),
        "attribution_text": attribution_text(photo),
        **video_fields(photo),
    }


def video_fields(photo: dict) -> dict:
    """動画作品にDrive直接ダウンロードURLとYouTube URLを付ける。"""
    out = {}
    drive_url = photo.get("driveUrl") or ""
    m = re.search(r"/file/d/([\w-]+)", drive_url)
    if m:
        out["video_url"] = (
            f"https://drive.usercontent.google.com/download?id={m.group(1)}"
            "&export=download&confirm=t"
        )
    if photo.get("youtubeUrl"):
        out["youtube_url"] = photo["youtubeUrl"]
    genres = photo.get("genres") or ([photo["genre"]] if photo.get("genre") else [])
    if "VIDEOS" in genres and "video_url" not in out:
        out["video_note"] = (
            "No direct download available for this video. "
            "Open the Flickr page (page_url) and save the video manually from there."
        )
    return out


def write_json(path: Path, obj) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text + "\n", encoding="utf-8")
    return path.stat().st_size


def build_llms_txt(catalog: dict) -> str:
    genre_lines = "\n".join(
        f"- {g['label']} ({g['id']}): {g['count']} photos — {g['url']}"
        for g in catalog["genres"]
    )
    return f"""# {SITE_NAME}

> {SITE_DESCRIPTION}
> Total: {catalog['total_photos']} photos. All photos are CC BY 4.0 or CC0.

This site provides machine-readable routes for AI agents. Recommended order: 1. Remote MCP server, 2. Search API, 3. Static JSON (full sync only). Do not download search-index.json (about 2.7MB) for ordinary searches — use /api/search instead. Metadata is mostly Japanese, so search with Japanese keywords. When presenting a photo with requires_attribution=true, always include its attribution_text and page_url verbatim. image_url and video_url are direct download links (no authentication); an agent with file access can download and save them, recording attribution_text alongside. Records with video_note instead of video_url cannot be downloaded directly — report their page_url for manual saving.

## Search API (recommended)

Base URL: {WORKER_BASE_URL}

- Search photos: GET {WORKER_BASE_URL}/api/search?q=<keyword>&genre=<GENRE_ID>&license=<CC_BY|CC0>&limit=<1-100, default 20>
  - `q` matches title, description and tags (Japanese keywords work as-is; space-separated terms are ANDed, max 8 terms). Prefix a term with `-` to exclude it (e.g. `q=階段 -駅`), or use `exclude=<terms>` (space-separated, max 8).
  - `author=<display name>` filters by author (exact match, e.g. `author=苦労 猫`).
  - `year_from=<YYYY>` / `year_to=<YYYY>` filter by the year the photo was taken (inclusive).
  - `sort=<random|date_desc|date_asc>` orders results (default: archive order). With `sort=random`, pass `seed=<any string>` to keep pagination stable across requests.
- List genres: GET {WORKER_BASE_URL}/api/genres
- Get one photo: GET {WORKER_BASE_URL}/api/photos/{{id}}
- OpenAPI 3.1 spec: GET {WORKER_BASE_URL}/openapi.json

## Remote MCP server

- Endpoint (Streamable HTTP, no authentication): POST {WORKER_BASE_URL}/mcp
- Tools: `list_genres`, `search_photos` (q, exclude, genre, license, author, year_from, year_to, sort, seed, limit, offset), `get_photo` (id)

## Static data files

- Catalog (genres, counts, licenses, endpoints): {SITE_URL}/api/catalog.json
- Lightweight search index (all photos, minimal fields): {SITE_URL}/api/search-index.json
- Per-genre photo lists: {SITE_URL}/api/genres/{{GENRE_ID}}.json

## Genres

{genre_lines}

## License and attribution rules

- CC BY 4.0 photos REQUIRE attribution. CC0 photos do not require it, but attribution is appreciated.
- Every photo record includes an `attribution_text` field. When you use or present a photo, copy `attribution_text` verbatim as the credit line. Do not drop or rewrite it.
- License URLs: CC BY 4.0 = https://creativecommons.org/licenses/by/4.0/ , CC0 1.0 = https://creativecommons.org/publicdomain/zero/1.0/

## Notes for agents

- Search results are capped (default 20, max 100). Narrow with `q` / `genre` / `license` instead of paging through everything.
- `image_url` is the full-size image, `thumb_url` is a smaller preview, `page_url` is the original Flickr page.
"""


def main() -> None:
    root = repo_root()
    src = root / INPUT_FILENAME
    data = json.loads(src.read_text(encoding="utf-8"))
    photos = data["photos"]
    genre_defs = data.get("genres") or []
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    records = [light_record(p) for p in photos]

    # ジャンル別件数（genres 配列に含まれるものを数える）
    counts = Counter()
    for r in records:
        for gid in r["genres"]:
            counts[gid] += 1

    # データ側に定義がないジャンル ID が写真に現れた場合も拾う
    known_ids = [g["id"] for g in genre_defs]
    for gid in counts:
        if gid not in known_ids:
            genre_defs.append({"id": gid, "label": gid})
            known_ids.append(gid)

    catalog = {
        "name": SITE_NAME,
        "description": SITE_DESCRIPTION,
        "site_url": SITE_URL,
        "total_photos": len(records),
        "generated_at": generated_at,
        "source_generated_at": data.get("generatedAt"),
        "licenses": [
            {"id": lid, **info} for lid, info in LICENSES.items()
        ],
        "genres": [
            {
                "id": g["id"],
                "label": g.get("label") or g["id"],
                "count": counts.get(g["id"], 0),
                "url": f"{SITE_URL}/api/genres/{g['id']}.json",
            }
            for g in genre_defs
        ],
        "endpoints": {
            "catalog": f"{SITE_URL}/api/catalog.json",
            "search_index": f"{SITE_URL}/api/search-index.json",
            "genre_photos": f"{SITE_URL}/api/genres/{{GENRE_ID}}.json",
            "llms_txt": f"{SITE_URL}/llms.txt",
            "search_api": f"{WORKER_BASE_URL}/api/search?q=&genre=&license=&limit=20",
            "genres_api": f"{WORKER_BASE_URL}/api/genres",
            "photo_api": f"{WORKER_BASE_URL}/api/photos/{{id}}",
            "openapi": f"{WORKER_BASE_URL}/openapi.json",
            "mcp": f"{WORKER_BASE_URL}/mcp",
        },
    }

    total_bytes = 0
    size = write_json(root / "api" / "catalog.json", catalog)
    total_bytes += size
    print(f"api/catalog.json: {size:,} bytes")

    for g in genre_defs:
        gid = g["id"]
        items = [r for r in records if gid in r["genres"]]
        size = write_json(
            root / "api" / "genres" / f"{gid}.json",
            {
                "genre": {"id": gid, "label": g.get("label") or gid},
                "count": len(items),
                "generated_at": generated_at,
                "photos": items,
            },
        )
        total_bytes += size
        print(f"api/genres/{gid}.json: {len(items)} photos, {size:,} bytes")

    size = write_json(
        root / "api" / "search-index.json",
        {
            "generated_at": generated_at,
            "total_photos": len(records),
            "photos": records,
        },
    )
    total_bytes += size
    print(f"api/search-index.json: {len(records)} photos, {size:,} bytes")

    llms_path = root / "llms.txt"
    llms_path.write_text(build_llms_txt(catalog), encoding="utf-8")
    size = llms_path.stat().st_size
    total_bytes += size
    print(f"llms.txt: {size:,} bytes")

    print(f"done: {len(records)} photos, {len(genre_defs)} genres, total {total_bytes:,} bytes")


if __name__ == "__main__":
    main()
