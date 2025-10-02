# Pomodoro Timer — Deno Deploy 仕様/実装計画（更新版）

本ドキュメントは、インストール不要（Web）、Mac想定、Deno
Deployで配信するポモドーロ・タイマーの技術選定・機能仕様・実装計画をまとめる。音（Web Audio
等）は今回の実装に含めない。

## 目的・背景

- 作業25分 + 休憩5分（可変）で回す。終了時に「ドンと」分かる全画面オーバーレイ表示。
- ユーザーの選択で休憩に入る／スキップできる。
- 追加インストール不要。ブラウザで開けば使える。HTTPSでPWAとして配信。
- サーバはDeno Deployを使用（静的配信 + 必要に応じて軽いAPI）。

## 技術選定

### クライアント（ブラウザのみ）

- 言語/構成: HTML + CSS + TypeScript（ES Modules, 可能な限りビルドレス）
- 使用API:
  - Fullscreen API: フェーズ終了時に全面オーバーレイを提示
  - Web Notifications: タブが背後でも通知（要許可, HTTPS必須）
  - Screen Wake Lock API: 対応ブラウザで画面スリープ抑止（任意, HTTPS）
  - Page Visibility: バックグラウンド時のタイマ精度を維持（終了時刻方式）
  - Service Worker + Cache Storage: オフライン対応/PWA化
  - localStorage: 設定の永続化（サーバ不要）

※ 音（ビープ/音声読み上げ等）は非対応とする。

### サーバ（Deno Deploy）

- 実行: `Deno.serve()` を入口に静的ファイル配信と軽いAPIをハンドリング
- 静的配信: `index.html`, `app.js`, `sw.js`, `manifest.webmanifest`, アイコン類
- キャッシュ: `ETag`/`Cache-Control`（immutable assetsに長期キャッシュ）
- 任意機能（今回の実装には含めない）:
  - Deno KV: 設定/統計のサーバ保存（匿名デバイスID紐付け）
  - Web Push: 購読保存とサーバ送信（VAPID鍵）
  - Cron Triggers: 定期メンテや集計

## 機能要件

### コア（初期実装に含む）

- 作業/休憩の分数設定（例: 25/5、最小1分）
- 開始/一時停止/再開/リセット
- フェーズ終了時の大きなオーバーレイ（ボタン: 次へ/スキップ）
- デスクトップ通知（ユーザー許可後）
- 画面全体の強調（初回操作でFullscreenを取得）
- 1サイクル=作業→休憩。サイクル数カウント
- Nサイクルごとに長休憩（例: 4回ごとに15分、可変）
- 自動開始トグル（作業→休憩/休憩→作業の自動遷移ON/OFF）
- アクセシビリティ（ARIA/コントラスト/フォントサイズ配慮）
- Screen Wake Lock（対応ブラウザでONにできる設定）

### 保存/同期（任意・今回含めない）

- localStorage: 設定（作業分/休憩分/長休憩/N/自動開始）
- サーバ保存: Deno KVに匿名`deviceId`で設定/使用統計を保存
- エクスポート: CSV (日/週/月の合計フォーカス時間とサイクル数)
- キーボード操作（Space: 開始/一時停止, Enter: 次へ, Esc: オーバーレイ閉）

### PWA

- オフライン起動（App Shellキャッシュ）
- アイコン/マニフェスト/テーマ色
- インストール（Dock/アプリとして起動可能）

### 非目標/制約

- タブ/ブラウザが閉じている状態での「オーバーレイ表示」は不可（Web制約）。代替：通知
- OSスリープは完全制御できない。Screen Wake Lockで軽減（対応ブラウザ限定）

## 画面/状態遷移

- 状態: `idle` → `focus`（作業）→ `break`（休憩）→（必要なら `long_break`）
- `paused` は各フェーズに割り込む一時停止
- 終了イベントでオーバーレイ提示 → ユーザー選択で次フェーズへ/待機へ
- タイマは「終了時刻（エポック）」を基準に、`setTimeout`/`requestAnimationFrame`で250ms目安に更新

## API設計（任意拡張・今回含めない）

- `GET /` → `index.html`
- `GET /assets/*` → 静的
- `POST /api/subscriptions` → Web Push購読を保存（KV）
- `POST /api/push/test` → 単発通知送信（開発用）
- `POST /api/events` → クライアントからのイベントログ（`phase_start/complete`, duration等）
- `GET /api/stats?window=today|week|month` → 集計応答

### KVキー設計（例）

- 設定: `settings:${deviceId}` → JSON
- 購読: `push_sub:${deviceId}:${endpointHash}` → JSON
- 統計: `stats:${date}:${deviceId}` → { focusMs, breaks, cycles }

## データモデル（クライアント）

```ts
/** バージョニング可能な設定 */
export type SettingsV1 = {
  workMin: number; // 作業分
  breakMin: number; // 休憩分
  longBreakMin: number; // 長休憩分
  cyclesPerLong: number; // 何サイクルごとに長休憩
  autoStartNext: boolean; // 自動遷移
  useWakeLock: boolean; // 画面スリープ抑止（対応ブラウザ）
};
```

## Deno Deploy 構成

### エントリポイント

- `main.ts` で `Deno.serve((req) => router(req))`
- ルーティング: パスで静的/APIを振り分け（1ファイルでも可）

### ディレクトリ構成案（仮なのでお任せ）

```
/
  main.ts                 # Deno.serve で静的+API
  deno.json               # タスク/パーミッション宣言
  static/
    index.html
    app.js                # TypeScriptならapp.tsをESMで配信可（Denoでのビルド不要方針）
    sw.js
    manifest.webmanifest
    icons/
      icon-192.png
      icon-512.png
  README.md
```

### 配信/キャッシュ方針

- `index.html`: `Cache-Control: no-store`
- 版付きアセット（`app.[hash].js`等）にする場合は
  `Cache-Control: public, max-age=31536000, immutable`
- ETag/Last-Modified を併用

### Deno Deploy 最新トピック（要点）

- `Deno.serve` が推奨エントリ。`fetch`ハンドラ互換でエッジ上で動作
- KVはDeployでも利用可能（匿名設定/統計に十分）。無料枠/レイテンシ/容量の制限に留意
- WebCrypto/Fetch/StreamsなどWeb標準APIがそのまま利用可能
- Cron Triggers（必要時のみ）。WebSocket/SSEは本件では不要

## 実装計画

### 初期実装（このフェーズで実装）

- クライアントのみで完結するSPA
  - タイマ/オーバーレイ/通知/Fullscreen/一時停止/再開
  - 長休憩/サイクル数/自動開始トグル
  - アクセシビリティ/キーボード操作/Wake Lock（対応時）
  - PWA（SW, manifest, オフライン）
- Deno側は静的配信のみ

### 将来（任意）

- KVでの匿名設定同期と使用統計
- CSVエクスポートAPI or クライアント生成
- Web Push購読登録とテスト送信（通知のみ）
- 簡易ダッシュボード（今日/週/月のフォーカス合計表示）
- 管理者向けメンテ/集計ジョブ（Cron）

## 画面仕様（概要）

- 上部: タイトル/設定（作業/休憩/長休憩/N/自動開始）
- 中央: カウントダウン（mm:ss）、状態表示（作業/休憩/長休憩/一時停止）
- 下部: ボタン（開始/一時停止/再開/リセット）
- フェーズ終了時: 全画面オーバーレイ（主ボタン: 次のフェーズへ、副ボタン: スキップ/待機）

## タイマ実装メモ（クライアント）

- 方式: `endAt = now + durationMs` を保持し、`Math.max(0, endAt - now)` で残り時間を算出
- バックグラウンドでも精度が落ちにくい（タイマスロットリングの影響を受けにくい）
- 更新間隔: 約250ms。描画は`requestAnimationFrame`/`setTimeout`

擬似コード:

```ts
class Timer {
  endAt = 0;
  remaining = 0;
  running = false;
  _id = 0;
  start(ms: number, onTick: (ms: number) => void, onDone: () => void) {
    this.endAt = Date.now() + ms;
    this.running = true;
    this._tick(onTick, onDone);
  }
  pause() {
    this.remaining = Math.max(0, this.endAt - Date.now());
    this.running = false;
    clearTimeout(this._id);
  }
  resume(onTick: (ms: number) => void, onDone: () => void) {
    if (!this.remaining) return;
    this.start(this.remaining, onTick, onDone);
  }
  stop() {
    this.running = false;
    clearTimeout(this._id);
  }
  _tick(onTick, onDone) {
    const loop = () => {
      const left = Math.max(0, this.endAt - Date.now());
      onTick(left);
      if (left <= 0) {
        this.running = false;
        onDone();
      } else this._id = setTimeout(loop, 250);
    };
    loop();
  }
}
```

## セキュリティ/プライバシー

- 収集は最小限（デフォルトは端末内のみ）。サーバ保存をONにする場合も匿名`deviceId`のみ
- CORS: 同一オリジン運用。APIを公開する場合は許可オリジンを限定
- Push: VAPID鍵の安全管理（環境変数）。通知は同意ベース

## 既知の制約と対応

- タブ/ブラウザを閉じている場合は通知のみ（オーバーレイ不可）
- OSスリープはWake
  Lockで軽減、完全には防げない。Macは「ディスプレイを自動でオフにしない」等の設定を案内
- iOS/Safariの制約でWake Lock/通知挙動が異なる可能性。機能検出で分岐

---

実装は次フェーズで行う。次のステップ候補（作業時に着手）:

1. 静的SPAと`main.ts`の最小サーバを追加
2. PWA（SW/manifest/icons）を同時に整備
3. KV/統計は別PRで拡張
