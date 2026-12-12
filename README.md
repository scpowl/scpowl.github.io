# Japanese Creative Commons Archive

日本の日常風景を中心とした写真アーカイブ。全写真が CC BY または CC0 で公開されており、クレジット表記（CC0 は推奨）のもと自由に利用できる。

- サイト: https://scpowl.github.io/
- 写真: 3,275枚 / 27ジャンル（2026-12-11時点）。画像本体は Flickr CDN 直リンク、動画は Google Drive 直接ダウンロード対応

## AI agents

AIエージェント向けの機械可読ルートを用意している。推奨順は MCP → 検索API → 静的JSON。

- llms.txt: https://scpowl.github.io/llms.txt
- Remote MCP server（Streamable HTTP、認証なし）: `POST https://jcca-archive-api.scpsyoukai.workers.dev/mcp`
  - ツール: `list_genres` / `search_photos` / `get_photo`
- Search API: `GET https://jcca-archive-api.scpsyoukai.workers.dev/api/search?q=階段&genre=STAIRS&license=CC_BY&limit=20&offset=0`
- OpenAPI 3.1: https://jcca-archive-api.scpsyoukai.workers.dev/openapi.json
- 静的JSON（全件同期用）: https://scpowl.github.io/api/catalog.json 、 https://scpowl.github.io/api/search-index.json 、 https://scpowl.github.io/api/genres/{GENRE_ID}.json

メタデータは日本語中心のため、検索キーワードは日本語を使うこと。各レコードの `attribution_text` をそのままクレジットとして使うこと（CC BY は必須、CC0 は推奨）。動画作品には `video_url`（Drive直接ダウンロード）と `youtube_url` が付く。

レート制限: IPごとに1分60回 / 1時間600回。

## AIエージェントへの指示出し

次のプロンプトをそのまま貼れば使える。

> https://scpowl.github.io/llms.txt を読んで、このアーカイブから「部屋」の写真を5枚探してください。各写真のタイトル、画像URL、attribution_text（クレジット）をそのまま提示してください。image_urlから画像をダウンロードして保存し、attribution_textをcredits.txtに記録してください。

検索キーワードは日本語で指定すること。メタデータは日本語中心。保存まで自動でできるかは、使うAIがファイル操作できるかで決まる。チャット型AIではURLとクレジットの提示までになる。

検索API・MCPでは、キーワードの除外（`-語`／`exclude`）、作者（`author`）、撮影年（`year_from`／`year_to`）の絞り込みと、ランダム表示・撮影日順（`sort`、`seed`）にも対応している。

## CLI

```sh
node cli/index.js search --q 階段 --limit 5
node cli/index.js genres
node cli/index.js photo 55666088323
```

## 構成

- `photos_2.json` — データ源（単一ファイル）
- `tools/build_api.py` — 静的API（api/、llms.txt）生成。GitHub Actions が自動再生成する
- `worker/src/index.js` — Cloudflare Worker（検索API + リモートMCP）。検索データは `worker/src/data.js` に同梱
- `tools/build_worker_data.py` — 同梱データ生成。photos_2.json 更新時は再実行して Worker を再デプロイする
- `cli/` — CLIクライアント
