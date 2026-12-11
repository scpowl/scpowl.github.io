#!/usr/bin/env python3
"""photos_2.json から Worker 同梱用データモジュール worker/src/data.js を生成する。

Worker はリクエスト時に外部 fetch せず、この同梱データを直接検索する
（コールドスタートの CPU 10ms 枠対策）。photos_2.json を更新したら
本スクリプトを再実行して Worker を再デプロイすること。
"""
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

# ===== 設定欄 =====
PHOTOS_JSON = r"/home/hatch/workspace/photo-archive-ai/data/photos_2.json"
OUTPUT_JS = r"/home/hatch/workspace/photo-archive-ai/worker/src/data.js"
BUILD_API_DIR = r"/home/hatch/workspace/photo-archive-ai/tools"
# ==================

sys.path.insert(0, BUILD_API_DIR)
from build_api import light_record  # noqa: E402


def main() -> None:
    data = json.loads(Path(PHOTOS_JSON).read_text(encoding="utf-8"))
    records = [light_record(p) for p in data["photos"]]
    counts = Counter()
    for r in records:
        for gid in r["genres"]:
            counts[gid] += 1
    genre_defs = data.get("genres") or []
    known = [g["id"] for g in genre_defs]
    for gid in counts:
        if gid not in known:
            genre_defs.append({"id": gid, "label": gid})
    catalog = {
        "total_photos": len(records),
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_generated_at": data.get("generatedAt"),
        "genres": [
            {"id": g["id"], "label": g.get("label") or g["id"], "count": counts.get(g["id"], 0)}
            for g in genre_defs
        ],
    }
    out = (
        "// 自動生成ファイル。tools/build_worker_data.py で再生成する。手で編集しない。\n"
        f"export const CATALOG = {json.dumps(catalog, ensure_ascii=False, separators=(',', ':'))};\n"
        f"export const PHOTOS = {json.dumps(records, ensure_ascii=False, separators=(',', ':'))};\n"
    )
    Path(OUTPUT_JS).write_text(out, encoding="utf-8")
    print(f"data.js: {len(records)} photos, {Path(OUTPUT_JS).stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
