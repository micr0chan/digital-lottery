# デジタル抽選会（本番公開用Webアプリ）

QRコードから認証不要で参加できる、はずれなしのデジタル抽選会です。
アンケート3問 → 確認画面 → スクラッチ抽選 → 結果画面（クーポンコード発行）の流れで、
景品の残り本数・抽選履歴・リセットは管理者ページ（合言葉ログイン）でのみ扱えます。

## 仕様

- 抽選プール：全2,000本をはずれなしで初期化時にシャッフル生成（1等65／2等161／3等1,613／特別賞161）。
  抽選のたびにサーバー側でプールから1本消費するので、在庫が尽きた賞は絶対に出ません。全本数終了後は「終了しました」画面になります。
- スクラッチ：結果は抽選時点でサーバーが決定済み。銀色の面をこすって45%以上削ると結果を表示（「すべてめくる」リンクも併設）。
- クーポンコード：抽選ごとにランダム英数字8桁を発行、有効期限は2026年12月20日まで（固定）。
- 参加者向け画面・APIには残り本数を一切含めません。
- データは `data/store.json` に保存（書き込みは一時ファイル＋リネームで原子的）。管理者合言葉はハッシュ化して保存します。

## ローカル起動

```bash
node server.js
# → http://localhost:3000/ （参加者画面）
# → http://localhost:3000/admin （管理者画面）
```

外部依存パッケージは不要です（Node.js 18以上、標準モジュールのみ）。

## 環境変数

| 変数 | 既定値 | 説明 |
|---|---|---|
| `PORT` | `3000` | 待ち受けポート |
| `ADMIN_PASSWORD` | `1234` | 管理者合言葉の**初期値**（初回起動時にデータファイルへ保存。以後は管理者ページで変更可。この変数を変えても既存データには効きません） |
| `DATA_DIR` | `./data` | `store.json` の保存先 |

管理者の初期合言葉は、環境変数 `ADMIN_PASSWORD` があればその値、なければ `1234` です。
本番では必ず `ADMIN_PASSWORD` を設定するか、初回ログイン後に管理者ページで変更してください。

## デプロイ

### Render（Node対応ホスティングの例）

同梱の `render.yaml`（Blueprint）を使うと、Starterプラン＋1GB Persistent Disk（`/var/data`）＋
`DATA_DIR=/var/data` の構成でそのまま作成できます。`ADMIN_PASSWORD` は作成時に聞かれるので、
初期値のままにせず任意の合言葉を設定してください。

1. このフォルダをGitリポジトリにして GitHub 等へ push。
2. Render で New → Web Service を作り、リポジトリを接続。
   - Runtime: Node / Build Command: なし（空欄または `echo ok`） / Start Command: `node server.js`
3. Environment に `ADMIN_PASSWORD` を設定。
4. **注意（データ永続化）**：無料プラン等では再デプロイでファイルが消え、抽選データもリセットされます。
   イベント期間中データを持たせたい場合は Persistent Disk を `/app/data`（または `DATA_DIR` で指定した先）にマウントしてください（有料）。

その他の Node 対応ホスティング（Railway、Fly.io 等）でも同様に `node server.js` で起動でき、`PORT` は各サービスの指定に従います。

### VPS / Docker

```bash
docker build -t digital-lottery .
docker run -d --name digital-lottery -p 3000:3000 \
  -e ADMIN_PASSWORD='your-password' \
  -v lottery-data:/app/data \
  digital-lottery
```

Docker を使わない場合は VPS に Node.js を入れ、`node server.js` を systemd / pm2 等で常駐させ、必要に応じて Nginx 等でHTTPS化してください。

### 公開に必要なもの

- 公開先サービスのアカウント（Render / Railway / VPS など）と、サービスの料金プラン（永続ディスクを使う場合は有料プラン）。
- 独自ドメインは任意（サービスの発行URLでもQRコードは作れます）。
- 公開URLが決まったら、そのURLでQRコードを作成して会場に掲示します。

## カスタマイズ

賞の名前・本数・景品説明文は `server.js` 先頭の `PRIZES` を編集してください（本数を変えたら管理者ページでリセットすると新しいプールが生成されます）。
アンケートの設問は `server.js` の `SURVEY` と `index.html` の `QUESTIONS` の両方を同じ内容に編集してください。

## ファイル構成

```
digital-lottery-app/
├─ server.js        # サーバー本体（標準モジュールのみ）
├─ ルート
│  ├─ index.html    # 参加者画面（アンケート→スクラッチ→結果）
│  └─ admin.html    # 管理者画面
├─ data/            # store.json（自動生成・永続化データ）
├─ Dockerfile
└─ README.md
```
