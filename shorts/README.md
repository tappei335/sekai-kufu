# ショート動画の自動作成

台本(`episode.yaml`)と絵(SVG や写真)から、YouTube「世界の工夫図鑑」向けの縦型ショート動画を書き出します。

```
台本と出典 → 読み上げ(VOICEVOX) → 映像と字幕(Chromium) → BGM と音量調整(ffmpeg) → 品質の測定
```

## 準備

Node.js 22.18 以上、ffmpeg、Docker が必要です。

```sh
cd shorts
npm ci
npx playwright install chromium
docker compose up -d      # 読み上げエンジン
```

## 使い方

```sh
npm run shorts -- new my-topic       # ひな形を作る
npm run shorts -- check my-topic     # 台本と出典を確かめる
npm run shorts -- preview my-topic   # 全セリフの画面と読みを確かめる
npm run shorts -- build my-topic     # 動画を書き出す
```

`output/my-topic/` にできるもの:

| ファイル | 内容 |
|---|---|
| `video.mp4` | 1080×1920、30fps、-14 LUFS |
| `cover.jpg` | 表紙の画像 |
| `captions.srt` | 字幕 |
| `metadata.json` | 題名・説明・タグなど。YouTube Data API の `videos.insert` と同じ項目名で、公開範囲は「非公開」 |
| `report.json` | 品質の測定結果。`passed` が `false` の動画は投稿しない |

エピソードを変更したプルリクエストでは、GitHub Actions が同じ手順で動画を書き出し、実行結果のページに添付します。このリポジトリは公開なので、添付した動画も GitHub にログインした人なら誰でもダウンロードできます。

## 構成

- `channel.yaml`: 声、BGM、投稿の共通設定
- `episodes/<名前>/`: 動画 1 本分の台本と素材
- `src/`: 書き出しの処理。見た目は `src/web/stage.css` と `stage.js`
- [`docs/episode-guide.md`](docs/episode-guide.md): 台本と絵の作り方(Claude に新しい動画を頼むときもこれに従う)

## 権利

- 音声は `VOICEVOX:話者名` の表記が必要で、説明文に自動で入ります。声を変えるときは、その話者の利用規約を確かめてください。
- BGM は番号をもとにプログラムが作曲するので、外部の音源は使っていません。
- フォント(Zen 角ゴシック New、Dela Gothic One)は SIL Open Font License です。
