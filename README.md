# Pomodoro Timer (Deno Deploy)

Lightweight Pomodoro timer designed for Deno Deploy. HTML/CSS/TypeScript front-end served as static
assets from a minimal `Deno.serve` entrypoint. Implements the core requirements from `pomodoro.md`
including full-screen overlays, auto-cycle handling, browser notifications, optional Screen Wake
Lock, and PWA support.

## Prerequisites

- [Deno](https://deno.land/) 1.45 or later

## Available tasks

```sh
deno task serve   # Run the server locally
deno task dev     # Run with file watching
deno task build   # Bundle static/app.ts -> static/app.js
deno task check   # Format + lint
```

## Development workflow

1. Update TypeScript in `static/app.ts` and service worker in `static/sw.js`.
2. Run `deno task build` to regenerate `static/app.js` before deploying.
3. `deno task serve` to verify the app locally (served at http://localhost:8000 by default).

The service worker precaches core assets for offline usage. Icons and manifest live under `static/`.
`main.ts` exposes only GET/HEAD and applies ETag-based caching.

## Deployment notes

Deploy `main.ts` to Deno Deploy. Ensure the latest `static/app.js` is committed. No KV or push
endpoints are implemented in this phase; only static delivery is active.

**Deno Deploy**

- Option A: GitHub 連携（推奨）
  1. `deno task build` で `static/app.js` を更新
  2. GitHub に新規リポジトリを作成（例: `yourname/pomodoro-deno`）
  3. ローカルを Git 初期化・初回 push
     - `git init`
     - `git add .`
     - `git commit -m "init: pomodoro deno deploy"`
     - `git branch -M main`
     - `git remote add origin https://github.com/<yourname>/<repo>.git`
     - `git push -u origin main`
  4. https://dash.deno.com/ にアクセス → New Project → GitHub リンク
  5. 対象リポジトリを選択、Production Branch を `main` に設定
  6. Entrypoint はリポジトリ直下の `main.ts`（自動検出されます）
  7. 環境変数や権限設定は不要（このフェーズでは静的配信のみ）
  8. Deploy を押下 → 成功後、割り当てられた URL で動作確認

  Note:
  - 本プロジェクトはサーバ側でビルドしません。`static/app.ts` を編集したら必ず `deno task build` →
    `git add static/app.js` → push してください。
  - `main.ts` は `app.js` に `Cache-Control: no-cache`
    を付与するため、更新反映しやすくなっています。SW キャッシュ更新が必要な場合は強制リロード or SW
    の Unregister を行ってください。

- Option B: 既存リポジトリからの再デプロイ
  - 変更: `deno task build` → `git commit` → `git push`
  - Deno Deploy 側は自動で再デプロイされます（GitHub 連携有効時）

- Option C: 手動アップロードを避ける理由
  - Deploy は GitHub 連携が最も簡単・再現性が高いです。CLI の `deployctl`
    は現在は推奨ではなく、GitHub 連携での自動化を推します。

**Git 初期設定メモ**

- グローバル設定例:
  - `git config --global user.name "Your Name"`
  - `git config --global user.email "you@example.com"`
  - `git config --global init.defaultBranch main`
- 既存リポジトリに後から追加する場合:
  - `git remote add origin https://github.com/<yourname>/<repo>.git`
  - `git push -u origin main`
