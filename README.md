# もんじゃ Azure セキュリティ

情シスの強い味方 / Monja Azure Security — Your Trusted IT Security Companion

Windows 11 向けのローカル監査アプリです。Microsoft Entra ID、Microsoft 365、Azure のデータを読み取り、ダッシュボード、明細、CSV、Excel で確認できます。

## インストールと起動

1. Windows に [Node.js](https://nodejs.org/ja/download) **22.9.0 以上**をインストールします。`node --version` で確認できます。
2. `SETUP.bat` を実行します。依存関係を導入し、`.env` がなければ `.env.example` をコピーして作成します。手動で作成する場合も、プロジェクト直下に `.env` としてコピーしてください。
3. `.env` に必要な設定を入力します。Web のポートは `PORT`（既定は `4387`）、Microsoft ログインは `CLIENT_ID`、CSV 収集は `AUDIT_TENANT_ID` などを設定します。[設定手順](SETUP.md)
4. `START.bat` を実行すると、`.env` の **`PORT` で起動**します。ターミナルに表示された URL を開きます。たとえば `PORT=4387` なら `http://localhost:4387/` です。ポートを変更したら `START.bat` で起動し直します。Microsoft ログインを使う場合は Entra アプリ登録のリダイレクトURIにも新しいポートを反映してください。動作を試す場合は「デモを表示」を選べます。

## Microsoftログイン用の `CLIENT_ID` を設定する

1. Azure ポータルまたは Microsoft Entra 管理センターで「Microsoft Entra ID」→「アプリの登録」→「新規登録」を開きます。サポートされるアカウントの種類は「任意の組織ディレクトリ内のアカウント」を選びます。
2. 登録したアプリの「認証」で「シングルページ アプリケーション（SPA）」を追加し、リダイレクトURIに `http://localhost:4387/redirect.html` を登録します。`.env` の `PORT` を変更している場合は、そのポート番号を使います。
3. アプリの「概要」にある **アプリケーション（クライアント）ID** をコピーし、プロジェクト直下の `.env` の `CLIENT_ID=` に貼り付けて保存します。アプリのクライアントIDと、監査対象のテナントID（`AUDIT_TENANT_ID`）は別の値です。
4. `START.bat` で起動し直し、「Microsoftでログイン」を選びます。監査機能に追加の同意が必要な場合は「追加の認証・アクセス許可」を選びます。[Entraの登録手順](SETUP.md#entra-id-への登録) · [機能ごとの権限](PERMISSIONS.md)

## Entraの対話型サインインログを取り込む

Entra ID P1 以上がなく Graph で取得できない場合も、管理画面から対話型サインインログを CSV でダウンロードできます。[Microsoft公式の手順](https://learn.microsoft.com/ja-jp/entra/identity/monitoring-health/howto-download-logs)

1. Entra 管理センターで「Entra ID」→「監視と正常性」→「サインイン ログ」を開き、対象テナントと期間を確認します。「ユーザーのサインイン（対話型）」を選び、「ダウンロード」から CSV を保存します。ファイル名の例は `InteractiveSignIns_2026-11-23_2026-11-30.csv` です。
2. アプリで Microsoft にログインするか、「接続・権限設定」で対象テナントIDを確認して「CSV監査を開始」を押します。
3. ダッシュボードの「選択した項目を取得」→「CSVを優先」で、ダウンロード元のテナントIDを確認し、「Entra ID サインインログ（CSV）」で `InteractiveSignIns_*.csv` を選びます。テナントID欄の初期値は `.env` の `AUDIT_TENANT_ID` です。
4. 「ログイン履歴分析」にチェックを入れ、「選択した項目を取得」を押します。全行を見るには「ログイン履歴分析」画面で表示を「明細」に切り替えます。

Exchange Online・SharePointのCSVも必要な場合は、初回に `SETUP_AUDIT_CSV.bat`、収集時に `EXPORT_AUDIT_CSV.bat` を実行します。「CSVを優先」で、出力された `audit-data/csv-日時-識別子/` フォルダーを選びます。対話型サインインログと同時に取り込めます。

| 資料 | 内容 |
| --- | --- |
| [SETUP.md](SETUP.md) | Node.js、.env、Entra ID アプリ登録、CSV収集のセットアップ |
| [USER_GUIDE.md](USER_GUIDE.md) | デモ、オンライン監査、CSV 監査、出力 |
| [PERMISSIONS.md](PERMISSIONS.md) | 委任権限と管理者ロール |
| [LICENSE_MATRIX.md](LICENSE_MATRIX.md) | プランと取得範囲 |
| [API_REFERENCES.md](API_REFERENCES.md) | Microsoft 公式APIとコマンドレット |
| [SECURITY.md](SECURITY.md) | データ経路、保存、アクセス制御 |
| [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md) | 未実装、部分取得、代替手段 |
| [DEPLOYMENT.md](DEPLOYMENT.md) | 公開ランディングと将来の移行 |
| [TEST_RESULTS.md](TEST_RESULTS.md) | テスト結果と実テナント確認項目 |

`samples` に架空データを同梱します。Microsoft Graph は v1.0 を使用します。
