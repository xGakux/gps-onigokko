# TAGRADAR — GPSリアル鬼ごっこ (PWA / Netlify)

スマホのブラウザからURLを開くだけで遊べる、ハントナウ風のリアルタイムGPS鬼ごっこWebアプリ（PWA）です。  
フロントエンドは **Vite + React + TypeScript + Leaflet**、バックエンドは **Netlify Functions + Netlify Database (Postgres)** で構成されており、外部の地図APIキー不要ですぐにNetlifyへデプロイできます。

## 主な機能

1. **リアルタイムGPSマップ＆定期「位置バレ」レーダー**
   - OpenStreetMap / CartoDB Dark の地図上にリアルタイムで位置を表示（屋外向け標準地図／夜間向けダークモード切替対応）。
   - サーバー側で「位置バレ」サイクルとフォグ・オブ・ウォー（可視範囲）を制御。公開ウィンドウ外では逃走者の最終探知位置のみがゴーストピンで表示されます。
2. **時間経過によるエリア縮小（セーフゾーン）**
   - ロビーの地図上で中心・初期半径・最終縮小半径・縮小開始タイミングを設定可能。
   - エリア外に出たプレイヤーには警告が表示され、逃走者がエリア外にいる間は鬼に現在地が自動公開されます。
3. **ルール切替（増え鬼／ノーマル）＆GPS距離による捕獲判定**
   - **増え鬼モード**: 確保された逃走者が鬼チームに寝返って仲間を追いかけます。
   - **ノーマルモード**: 確保された逃走者は観戦モードになります。
   - 鬼が捕獲可能距離（設定可能：10m〜35m）以内に入ると「🚨 確保する！」ボタンが出現し、サーバー側でも距離検証・トランザクション処理を行います。
4. **ワンタップ定型コール（チーム無線）**
   - 走りながら親指1本で送信できる役割別定型コール（鬼：「見つけた」「ここに来て」「追跡中」「了解」／逃走者：「鬼が近い」「ここにいる」「助けて」「了解」）。
   - 地図上に送信地点のパルスマーカーが表示され、チームメイトへ通知バナー＆サウンド・バイブで届きます。
5. **招待コード・QRコード・テスト用ボット＆仮想GPS**
   - 6文字コード、招待リンク（`/?room=CODE`）、QRコードで即参加。
   - 室内や1人でも動作確認できるよう、ロビーでの**AIボット追加**と、試合中の**仮想GPSモード（地図タップで移動）**を搭載しています。

## Render で24時間常時公開する（無料・クレカ不要）

[render.yaml](./render.yaml) を同梱しているため、GitHub にプッシュして Render の **Blueprints** から連携するだけで自動ビルド＆固定URLが発行されます：

1. このフォルダを GitHub リポジトリへプッシュ
2. https://dashboard.render.com/blueprints を開く
3. **New Blueprint Instance** → リポジトリを選択 → **Apply**
4. 完了後に発行される `https://tagradar-gps.onrender.com` などの固定URLをスマホで開くだけ（友達は登録不要）

（※ Render 無料プランは15分アクセスがないとスリープするため、久しぶりに開くときだけ起動に30〜50秒ほどかかります。一度起きれば試合中はスムーズに動作します）

## 登録不要ですぐスマホ公開する方法（Netlifyアカウント不要）

Netlify に登録しなくても、自分の PC 上のスタンドアロンサーバー＋無料HTTPSトンネルですぐスマホ同士で遊べます：

```bash
# ターミナル1: 本番ビルド＆スタンドアロンサーバー起動 (http://localhost:3000)
npm run play

# ターミナル2: 登録不要の無料HTTPS公開URLを発行（スマホGPS対応）
npm run tunnel
```

表示された `https://〜.trycloudflare.com` をスマホで開けば、友達も登録なしで参加できます。

## ローカル開発（Netlify 構成）

```bash
# 1. 依存パッケージをインストール
npm install

# 2. ローカルの Netlify Database へマイグレーションを適用（初回のみ）
npm run db:migrate
# （Netlify CLI が入っている場合は `npx netlify database migrations apply` でも可）

# 3. 開発サーバー起動（@netlify/vite-plugin が Functions とローカル Postgres を自動で起動します）
npm run dev
```

## Netlify へのデプロイ

`@netlify/database` と `netlify/database/migrations/` が含まれているため、Netlify へ接続してデプロイすると **Postgres データベースのプロビジョニングとマイグレーション適用が自動で行われます**。

```bash
# Netlify CLI からプレビューデプロイ
npx netlify deploy

# 本番デプロイ
npx netlify deploy --prod
```

> **スマホGPS利用時の注意**: ブラウザの Geolocation API は **HTTPS** 環境（または `localhost`）でのみ動作します。実際のスマホ同士で遊ぶ場合は Netlify にデプロイした `https://...netlify.app` のURLを開いてプレイしてください。
