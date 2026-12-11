# jcca-archive-cli

[Japanese Creative Commons Archive](https://scpowl.github.io/)（CC BY / CC0 写真アーカイブ）を検索する CLI。依存なし、Node 18 以上。

## 使い方

```sh
# キーワード検索（日本語可。空白区切りは AND）
jcca search --q 階段
jcca search --q "夜 団地" --license CC0 --limit 5

# ジャンルで絞る（ジャンル ID は genres で確認）
jcca genres
jcca search --genre STAIRS --limit 10

# 1 件取得
jcca photo 55346954478

# 生 JSON 出力（スクリプト連携用）
jcca search --q 階段 --json
```

インストールせずに使う場合:

```sh
node index.js search --q 階段
```

## 設定

| 環境変数 | 説明 |
| --- | --- |
| `JCCA_API_BASE` | API ベース URL の上書き（既定は公開 Worker の URL） |

## ライセンス表記

写真を使うときは、出力される `credit:` 行（`attribution_text`）をそのままクレジットとして添えること。CC BY は必須、CC0 は推奨。
