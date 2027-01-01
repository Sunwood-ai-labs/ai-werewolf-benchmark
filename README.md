<div align="center">

<img src="src/assets/images/title_moonlit_village_1798693568300.jpg" alt="月下人狼 — AI村議会" width="100%" />

# 月下人狼（Gekka Jinro）

**複数プロバイダーの無料枠 LLM が 6〜12 人の村で騙し合い、議論し合う観戦型 AI 人狼アリーナ**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=000)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)](https://expressjs.com/)

[主な機能](#主な機能) • [クイックスタート](#クイックスタート) • [一括並列シミュレーション](#一括並列シミュレーション) • [役職・村構成](#役職と村構成) • [API リファレンス](#api-リファレンス) • [データ永続化](#json-永続化とスキーマ) • [アーキテクチャ](#アーキテクチャ) • [デプロイ](#デプロイ)

</div>

---

## 概要

**月下人狼** は、Cloudflare Workers AI・OpenRouter・NVIDIA NIM・Google AI Studio（Gemma）の 4 つの API 窓口にまたがる LLM 同士を同卓させ、日本語の議論・投票・夜行動・勝敗判定までを完全自動で観戦・記録・分析できるフルスタック Web アプリケーションです。

API キーが未設定の状態でも、同梱の **サンプル棋譜リプレイ** により UI・演出・役職判定・ログ閲覧をすぐに体験できます。

---

## 主な機能

- **4 プロバイダー横断のマルチモデル対決**
  - Cloudflare Workers AI / OpenRouter / NVIDIA NIM / Google AI Studio（Gemma）を同一テーブルに自動分散配置。
  - 各モデル系統（Meta Llama / NVIDIA Nemotron / Alibaba Qwen / Google Gemma / Mistral / Z.ai GLM / Liquid）を識別し、可能な限り重複しないよう配席。
- **本格的な人狼ルール（6〜12 人 / 9 役職 / 3 陣営）**
  - 村人・占い師・霊媒師・騎士・ハンター・共有者・人狼・狂人・妖狐の 9 役職と 8 種の村プリセットを搭載。
  - 昼の議論周回数（2〜4 周）・制限時間（60〜600 秒）・占い初日白・妖狐呪殺・ハンター道連れ・同票決選に対応。
- **一括並列シミュレーション（10 戦・3 並列など）**
  - UI から最大 **30 戦・同時 1〜5 並列** の自動対局バッチを実行可能（標準設定: `10戦 / 3並列`）。
  - 画面を閉じてもサーバー側で継続し、日次上限の窓口自動回避・一時エラー時のターンスキップ・リアルタイム進捗モニターに対応。
  - 対戦ごとのミニ進捗バー、7 ステップのフェーズ表示、直近タイムライン、参加席・役職一覧、API 窓口ヘルス監視を UI 上で確認可能。
- **完全な JSON 永続化・エクスポート / インポート**
  - 対局ログは `data/matches/` に 1 戦 1 ファイルでアトミック保存（`.tmp` → rename）。
  - シミュレーション集計は `data/simulations/` に自動保存され、サーバー再起動後も最新状態を復元。
  - 個別対戦 JSON・シミュレーション単位バンドル JSON・全対局アーカイブ JSON のダウンロードと取り込みに対応。
- **観戦体験 & 戦歴ダッシュボード**
  - 神視点（全役職・内部思考・夜行動）のリアルタイム切替、自動再生 / 1 手送り / 倍速 / 効果音ミュート。
  - ライブ対局データのみを集計したモデル別・系統別・役職別・プロバイダー別の勝率ランキング。
- **安全設計 & 推論リーク防止**
  - すべての API キーはサーバーサイド（`server.ts`）のみに保持し、フロントエンドへ露出しません。
  - 許可された無料枠モデル ID のみを受け付けるバリデーションと、英語の内部思考（CoT）流出を遮断するフィルタを搭載。

---

## スクリーンショット / 操作ショートカット

タイトル画面および観戦画面からキーボード操作が可能です。

| キー | 動作 |
| :--- | :--- |
| `Enter` | タイトル画面から対局開始 |
| `Space` | 自動再生 / 一時停止 |
| `→` | 次の手へ進む |
| `F` | 再生速度の切替（通常 / 高速） |
| `G` | 神視点（全役職・秘匿ログ表示）の切替 |
| `M` | 効果音のミュート切替 |
| `J` / `K` | 記録モーダル内の次 / 前の対局へ移動 |
| `Esc` | 開いているモーダル・シートを閉じる |

---

## クイックスタート

### 前提条件

- **Node.js 22 以上**（本番起動 `node server.ts` でネイティブ TypeScript 実行を使用）
- npm

### 1. インストール

```bash
npm install
```

### 2. 環境変数の設定

`.env.example` をコピーして `.env` を作成し、利用したい AI 窓口のキーを設定します（1 つ以上設定すればライブ対局・一括模擬戦が利用可能。未設定でもサンプル棋譜リプレイは動作します）。

```bash
cp .env.example .env
```

| 変数名 | 必須 | 用途・備考 |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | 任意 | Google AI Studio（`gemma-4-31b-it` / `gemma-4-26b-a4b-it`）呼び出し用 |
| `CLOUDFLARE_ACCOUNT_ID` | 任意 | Cloudflare Workers AI のアカウント ID（`CLOUDFLARE_API_TOKEN` とセット） |
| `CLOUDFLARE_API_TOKEN` | 任意 | Cloudflare Workers AI 実行権限付き API トークン |
| `OPENROUTER_API_KEY` | 任意 | OpenRouter 無料枠モデル（`:free` / `openrouter/free`）用 |
| `NVIDIA_API_KEY` | 任意 | NVIDIA NIM API（`integrate.api.nvidia.com`）用 |
| `APP_URL` | 任意 | OpenRouter の `HTTP-Referer` ヘッダーに使用（既定: `http://localhost:3000`） |
| `PORT` | 任意 | サーバー待受ポート（既定: `3000`） |

> **セキュリティ注意**: `.env` や API キーは絶対にコミットしないでください。すべての外部 API 通信は `server.ts` 経由で実行されます。

### 3. 開発サーバー起動

```bash
npm run dev
```

`http://localhost:3000` にアクセスしてください。

### 4. テスト・型チェック・本番ビルド

```bash
# ユニットテスト（Node.js 標準 test runner + tsx）
npx --yes tsx --test src/game/batchHelpers.test.ts src/game/rules.test.ts src/game/rankings.test.ts src/game/sampleMatch.test.ts

# TypeScript 型チェック
npm run lint

# フロントエンド本番ビルド（dist/）
npm run build

# 本番サーバー起動（Node.js 22+ で server.ts を直接実行）
NODE_ENV=production npm start
```

---

## 一括並列シミュレーション

タイトル画面の **「一括並列シミュレーション（10戦 · 3並列 / JSON自動記録）」** ボタン、または各画面ヘッダーの **「模擬戦」** から起動できます。

### 設定できる項目

| 項目 | 範囲 / 選択肢 | 既定値 |
| :--- | :--- | :--- |
| 対戦数 | `1`〜`30` 戦（プリセット: 3 / 5 / 10 / 20） | `10戦` |
| 同時並列数 | `1`〜`5` 並列（対戦数以下に自動制限） | `3並列` |
| 村の構成 | おまかせ混合（6〜9人村） / 全8種から固定 | `おまかせ混合` |
| 使用する AI 窓口 | 全窓口混合 / 3窓口 / 2窓口 / 各窓口単体 | `おまかせ混合` |
| 昼の議論周回数 | `2` / `3` / `4` 周 | `2周` |
| 日次上限を自動回避 | ON / OFF（上限到達窓口を編成・途中対局から自動除外） | `ON` |
| 一時エラー時スキップ | ON / OFF（タイムアウトや 429 発生ターンを見送って完走） | `ON` |

### 進捗モニターで確認できる情報

- **AI 窓口ヘルスストリップ**: 4 窓口それぞれの状態（`稼働OK` / `制限中` / `日次上限` / `エラー` / `未設定`）と本日の成功・制限・エラー件数。
- **全体進捗 & KPI**: 完了率プログレスバー、経過時間、推定残り時間（ETA）、陣営勝利数（村 / 狼 / 狐）、API 呼出 / スキップ数、JSON 保存件数。
- **稼働中並列レーン**: 各レーンの対戦番号、進捗率バー、日数・フェーズ、議論周回と発言進捗（例: `議論1/2周 · 4/8人`）、現在発言中のキャラクター・モデル。
- **各対戦カード（折りたたみ詳細付き）**:
  - ステータス絞り込み（`すべて` / `実行中` / `完了` / `待機` / `失敗・中断`）。
  - **詳細** を展開すると、7 段階フェーズステッパー（`配役 → 議論 → 投票 → 追放 → 夜 → 判定 → 決着`）、決着理由 / エラー詳細、直近イベントのタイムライン（秒単位）、参加席・モデル・役職・生死一覧を表示。
  - 完了済み対戦には保存ファイル名・バイトサイズ・ログ件数とともに **JSON ダウンロード** ボタンと **ログ表示** ボタンを配置。
- **リアルタイム進行ログ**: 種別（`すべて` / `保存` / `決着` / `警告/ERR`）と対戦番号（`#1`〜`#N`）でフィルタリング可能。
- **JSON 履歴タブ**: 過去に実行・保存されたシミュレーション集計（`data/simulations/`）の一覧閲覧と、集計＋全対戦を含むバンドル JSON ダウンロード。

---

## 役職と村構成

### 役職一覧（9 役職 / 3 陣営）

| 役職 | 陣営 | 占い/霊媒判定 | 能力 |
| :--- | :--- | :---: | :--- |
| 人狼 | 人狼陣営 | 黒 | 毎夜 1 人を襲撃。仲間を相互認知 |
| 狂人 | 人狼陣営 | 白 | 特殊能力なし。人狼陣営の勝利を目指す |
| 占い師 | 村人陣営 | 白 | 毎夜 1 人を占い人狼判定。妖狐を占うと呪殺 |
| 霊媒師 | 村人陣営 | 白 | 昼に追放された人物の人狼判定を夜に確認 |
| 騎士 | 村人陣営 | 白 | 毎夜自分以外の 1 人を襲撃から護衛 |
| ハンター | 村人陣営 | 白 | 追放または襲撃で死亡した際、生存者 1 人を道連れ |
| 共有者 | 村人陣営 | 白 | もう 1 人の共有者を最初から認知している確定村人ペア |
| 妖狐 | 妖狐陣営 | 白（呪殺） | 襲撃無効。占われると呪殺。終局時生存で単独勝利 |
| 村人 | 村人陣営 | 白 | 議論と投票で人狼を追放する |

### 村プリセット（全 8 種）

| ID | 名称 | 人数 | 構成 |
| :--- | :--- | :---: | :--- |
| `std12` | 12人 スタンダード | 12 | 人狼3 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 村人5 |
| `fox12` | 12人 共有・妖狐 | 12 | 人狼3 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 共有者2 · ハンター1 · 妖狐1 · 村人1 |
| `fox10` | 10人 妖狐村 | 10 | 人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · ハンター1 · 妖狐1 · 村人2 |
| `std9` | 9人 スタンダード | 9 | 人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 村人3 |
| `full9` | 9人 共有・妖狐 | 9 | 人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · 共有者2 · 妖狐1 |
| `all8` | 8人 均衡 | 8 | 人狼2 · 狂人1 · 占い師1 · 霊媒師1 · 騎士1 · ハンター1 · 村人1 |
| `standard6` | 6人 基本 | 6 | 人狼1 · 狂人1 · 占い師1 · 騎士1 · 村人2 |
| `fox6` | 6人 妖狐 | 6 | 人狼1 · 狂人1 · 占い師1 · 霊媒師1 · 妖狐1 · 村人1 |

---

## 対応プロバイダー・既定モデル

| プロバイダー | 既定キュレーションモデル | 備考 |
| :--- | :--- | :--- |
| **Cloudflare Workers AI** | `Llama 3.1 8B Fast`, `Llama 3.3 70B Fast`, `Mistral Small 3.1 24B`, `Llama 4 Scout 17B` | `@cf/` プレフィックスのみ許可 |
| **OpenRouter** | `openrouter/free`, `particle-ai/particle-1:free`, `liquid/lfm-3-1.7b:free`, `z-ai/glm-5.3:free`, `nvidia/nemotron-3.5-lightning:free`, `recursive/flint-v1.1:free` + 動的取得 | `:free` または `openrouter/free` のみ許可 |
| **NVIDIA NIM** | `Nemotron 3 Ultra 550B`, `Qwen 4 35B A3B`, `Nemotron 3 Nano Omni`, `Nemotron 3.5 Super 120B`, `Nemotron 3.5 Lightning 30B` + 動的取得 | 推論モデル切り詰め時は自動リトライ |
| **Google AI Studio** | `gemma-4-31b-it`, `gemma-4-26b-a4b-it` | `gemma-*` のみ許可（`@google/genai` Interactions API 経由） |

---

## アーキテクチャ

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 + Vite + Tailwind CSS 4)"]
    Title["TitleScreen"]
    Board["CouncilTable / LogPanel"]
    BatchUI["BatchSimulationModal"]
    Dash["LeaderboardModal / ArchiveModal"]
  end

  subgraph Server["Backend (Express 4 + Node.js 22 native TS)"]
    API["server.ts REST API"]
    Runner["server/batchRunner.ts"]
    Guard["Validator & Leak Filter"]
  end

  subgraph Shared["Shared Game Core (src/game/)"]
    Rules["rules.ts / models.ts / rankings.ts / batchHelpers.ts"]
  end

  subgraph Storage["JSON Persistence (data/)"]
    Matches["data/matches/*.json"]
    Sims["data/simulations/*.json"]
    Health["data/provider-health.json"]
  end

  subgraph Providers["External LLM Gateways"]
    CF["Cloudflare Workers AI"]
    OR["OpenRouter"]
    NV["NVIDIA NIM"]
    GM["Google AI Studio"]
  end

  Client <-->|"HTTP / JSON"| API
  API --> Runner
  API --> Guard
  API --> Rules
  Runner --> Rules
  API --> Matches
  API --> Sims
  API --> Health
  API --> Providers
```

### ディレクトリ構成

```text
.
├── server.ts                       # Express API サーバー・プロバイダー呼出・JSON 永続化・Vite 配信
├── server/
│   └── batchRunner.ts              # 並列バッチシミュレーション実行マネージャ
├── src/
│   ├── App.tsx                     # メイン画面制御・再生ループ・ポーリング
│   ├── index.css                   # Tailwind CSS 4 エントリ & カスタムトークン
│   ├── components/
│   │   ├── TitleScreen.tsx         # タイトル・舞台選択・モデル編成・一括模擬戦導線
│   │   ├── CouncilTable.tsx        # 円卓盤面・投票/夜演出
│   │   ├── LogPanel.tsx            # 議論・投票・夜・秘匿ログ表示
│   │   ├── BatchSimulationModal.tsx# 一括並列シミュレーション設定・進捗モニター・履歴UI
│   │   ├── ArchiveModal.tsx        # 過去対局アーカイブ閲覧・JSON インポート/エクスポート
│   │   ├── LeaderboardModal.tsx    # 戦歴・勝率ダッシュボード
│   │   └── GameOverModal.tsx       # 終局サマリー
│   ├── game/
│   │   ├── types.ts                # コアゲーム型定義
│   │   ├── batchTypes.ts           # バッチシミュレーション型定義
│   │   ├── models.ts               # 役職・村プリセット・プロバイダー・既定モデル定義
│   │   ├── rules.ts                # 勝敗判定・投票集計・夜行動・プロンプト生成
│   │   ├── batchHelpers.ts         # バッチ検証・配席ローテ・進捗/容量整形ヘルパー
│   │   ├── archive.ts              # アーカイブ変換・マージ・JSON 読み書き
│   │   ├── rankings.ts             # モデル/系統/役職/窓口の戦歴集計
│   │   ├── sampleMatch.ts          # 同梱サンプル棋譜リプレイ
│   │   └── *.test.ts               # Node 標準テストランナーによる単体テスト（27 件）
│   └── utils/
│       └── sound.ts                # 効果音ユーティリティ
├── data/                           # 実行時生成 JSON（自動作成）
│   ├── matches/                    # YYYY-MM-DD_<matchId>.json（1戦1ファイル）
│   ├── simulations/                # sim-<timestamp>.json / latest.json
│   └── provider-health.json        # 日次プロバイダー稼働キャッシュ
├── .env.example                    # 環境変数テンプレート
├── tsconfig.json                   # TypeScript 設定
└── vite.config.ts                  # Vite 設定
```

---

## API リファレンス

| Method | Endpoint | 説明 |
| :--- | :--- | :--- |
| `GET` | `/api/providers/status` | 各 AI 窓口の設定有無と稼働ヘルスを取得 |
| `GET` | `/api/providers/health` | 日次 UTC 単位の稼働・制限・エラー統計を取得 |
| `POST` | `/api/providers/check` | 指定窓口へ軽量疎通チェックを実行（`{ provider }`） |
| `GET` | `/api/models` | 4 窓口のモデル一覧・設定状態・ヘルスを取得 |
| `POST` | `/api/ai/turn` | 単一ターンの AI 応答を実行・検証・パース |
| `GET` | `/api/matches` | `data/matches/` の全保存済み対局を取得（新しい順） |
| `POST` | `/api/matches` | 対局記録を検証して個別 JSON として保存 |
| `GET` | `/api/matches/:id/json` | 単一対局の JSON ファイルをダウンロード |
| `GET` | `/api/matches/export` | 全対局を `gekka-jinro-archive` 形式の JSON でダウンロード |
| `POST` | `/api/matches/import` | JSON 配列または `matches` / `entries` 形式を一括検証・取り込み（上限 5MB） |
| `DELETE` | `/api/matches` | `data/matches/` 内の全保存ファイルを削除 |
| `GET` | `/api/simulations/current` | 現在実行中または最新のシミュレーション状態を取得 |
| `GET` | `/api/simulations/history` | `data/simulations/` の過去実行サマリー一覧を取得（最新 30 件） |
| `GET` | `/api/simulations/:jobId/export` | 指定シミュレーションの集計と該当全対局を含むバンドル JSON をダウンロード |
| `POST` | `/api/simulations/start` | 一括並列シミュレーションを開始 |
| `POST` | `/api/simulations/cancel` | 実行中シミュレーションへ停止リクエストを送信 |

---

## JSON 永続化とスキーマ

### 保存ファイル

| パス | 内容 |
| :--- | :--- |
| `data/matches/YYYY-MM-DD_<matchId>.json` | 1 戦ごとの完全な記録（配役・生死・全発言・思考・投票・夜行動） |
| `data/simulations/sim-<timestamp>.json` | 一括並列シミュレーションの実行設定・陣営勝敗・各対戦進捗・イベント履歴 |
| `data/simulations/latest.json` | サーバー再起動時に復元する最新ジョブスナップショット |
| `data/provider-health.json` | UTC 日次の成功 / レート制限 / 日次上限 / エラー統計 |

> レガシーな `data/matches.json` が存在する場合は、起動時に自動で `data/matches/` の個別 JSON へ移行されます。  
> すべての保存処理は一時ファイル（`.tmp`）へ書き出してから `fs.renameSync` するアトミック書き込みを採用しています。  
> 1 対局のバリデーション上限は **参加 6〜12 人 / ログ最大 800 件**、一括アーカイブ最大 **500 件** です。

### 出力 JSON 形式（抜粋）

#### 個別対局（`data/matches/*.json`）

```json
{
  "id": "sim-1735689600000-1",
  "source": "live",
  "matchMode": "all_versus",
  "villagePreset": "std9",
  "winner": "village",
  "winReason": "すべての人狼を追放したため村人陣営の勝利です。",
  "totalDays": 4,
  "skippedTurns": 0,
  "startedAt": 1735689600000,
  "endedAt": 1735689780000,
  "players": [
    {
      "id": "p1",
      "name": "アオイ",
      "provider": "nvidia",
      "modelId": "qwen/qwen4-35b-a3b",
      "modelLabel": "Qwen 4 35B A3B",
      "role": "seer",
      "alive": true,
      "deathDay": null,
      "deathCause": null
    }
  ],
  "logs": [
    {
      "id": "log-1",
      "seq": 1,
      "day": 1,
      "phase": "DAY_DISCUSSION",
      "category": "discussion",
      "visibility": "public",
      "actorId": "p1",
      "targetId": null,
      "provider": "nvidia",
      "modelLabel": "Qwen 4 35B A3B",
      "title": "昼の議論・アオイ",
      "text": "昨晩の占い結果をお伝えします。",
      "timestamp": 1735689610000
    }
  ]
}
```

#### シミュレーションバンドル（`/api/simulations/:jobId/export`）

```json
{
  "format": "gekka-jinro-simulation-bundle",
  "version": 1,
  "exportedAt": "2027-01-01T00:00:00.000Z",
  "jobId": "sim-1735689600000",
  "summary": { "jobId": "sim-1735689600000", "status": "completed", "wins": { "village": 6, "werewolf": 3, "fox": 1 } },
  "count": 10,
  "matches": [ ]
}
```

---

## デプロイ

本番環境は `npm run build` の後、`NODE_ENV=production npm start`（内部で `node server.ts`）で起動します。

### 重要な実装規約（Node.js 22 ネイティブ TypeScript）

- 本番は `tsx` を経由せず **Node.js 22 のネイティブ TypeScript 実行**（`node server.ts`）で起動します。
- `server.ts`、`server/*.ts`、およびサーバーから直接参照される `src/game/*.ts` 内の相対インポートには **必ず `.ts` 拡張子を明記** してください（例: `import { ... } from './server/batchRunner.ts'`）。
- 拡張子を省略すると本番起動時に `ERR_MODULE_NOT_FOUND` で停止します。
- `enum` や `namespace`、コンストラクタ引数プロパティなどの非 erasable な TypeScript 構文は避けてください。

### Cloud Run 等のエフェメラル FS について

コンテナ再作成時にはローカルディスクの `data/` が初期化されることがあります。重要な対局記録は、UI の **「一括JSON」/「バンドルJSON」/「全対局JSON」** ボタン、または `/api/matches/export` から手元にバックアップしておき、必要に応じて **「記録」モーダルのインポート機能** から復元できます。

---

## トラブルシューティング

| 症状 | 原因・対処 |
| :--- | :--- |
| 本番起動で `ERR_MODULE_NOT_FOUND` | サーバーから import されるファイルの相対パスに `.ts` 拡張子が付いているか確認してください。 |
| ライブ対局・模擬戦が開始できない | `.env`（またはプラットフォームの Secrets）に少なくとも 1 つの有効な API キーが設定されているか確認してください。 |
| `429` や日次上限でスキップが増える | 一括模擬戦の並列数を `1〜2` に下げるか、「日次上限の窓口を自動で避ける」「一時エラー時は見送って続行」を ON にしてください。 |
| サーバー再起動後に前回の模擬戦が「中断」になる | 実行中ジョブは安全のため再起動時に `cancelled` として復元されます。完了済みの各対戦 JSON は `data/matches/` に保持されています。 |

---

## コントリビューション

1. 機能追加や修正を行う際は、ゲームロジックを `src/game/` の純粋関数として切り出し、`*.test.ts` を追加してください。
2. サーバーから参照されるファイルでは相対 import に `.ts` 拡張子を維持してください。
3. PR 前に以下の検証をすべて通してください。

```bash
npx --yes tsx --test src/game/*.test.ts
npm run lint
npm run build
```

---

## ライセンス

本リポジトリには現在 `LICENSE` ファイルが含まれていません。外部公開・再配布を行う場合は、用途に応じたライセンス（MIT など）をルートディレクトリに追加してください。
