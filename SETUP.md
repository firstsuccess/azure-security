# セットアップ

## ローカル起動

1. Windows 11 に Node.js 22.9.0 以上を導入します。[Node.js公式ダウンロード](https://nodejs.org/ja/download)
2. `SETUP.bat` を起動します。依存関係をインストールし、`.env` がなければ `.env.example` から作成して、テストを実行します。手動で作成する場合は、プロジェクト直下に `.env.example` を `.env` としてコピーします。
3. `START.bat` を起動し、`http://localhost:4387/` を開きます。
4. ポートを変更する場合は `.env` に `PORT=任意のポート` を設定し、アプリ登録のリダイレクト URI とブラウザの URL を合わせてください。

## Entra ID への登録

1. Microsoft Entra 管理センターの「アプリの登録」で新規登録を作成します。サポートされるアカウント種類は「任意の組織ディレクトリ内のアカウント」を選びます。
2. 「認証」で **シングルページ アプリケーション** プラットフォームを追加し、`http://localhost:4387/redirect.html` を登録します。暗黙的フローのチェックは不要です。
3. アプリケーション（クライアント）ID を `.env` の `CLIENT_ID` に設定します。シークレットは作成不要です。
4. 「API のアクセス許可」に対象機能の **委任されたアクセス許可** を追加します。管理者同意が必要な場合は、対象テナントの管理者が同意します。対象機能とロールは [PERMISSIONS.md](PERMISSIONS.md) を参照してください。
5. `START.bat` を再起動し、Microsoft でログインします。ゲストとしてログインする場合は、先に「接続・権限設定」でログイン先テナントIDを指定できます。画面でテナント ID とユーザーを照合してから、対象メニューで取得します。

[Microsoft OAuth 2.0 認可コードフロー](https://learn.microsoft.com/ja-jp/entra/identity-platform/v2-oauth2-auth-code-flow)

## CSVを一括収集する

初回は `SETUP_AUDIT_CSV.bat` を実行します。未導入の監査用モジュールを現在のWindowsユーザーにインストールします。PowerShell 7がなければWinGetを使用します。WinGetのないPCでは画面に表示されるMicrosoft公式のMSI手順でPowerShell 7を導入してから再実行してください。インストール中に表示される確認に応答してください。

`EXPORT_AUDIT_CSV.bat` をダブルクリックします。バッチは同じフォルダーの `.env` を実行のたびに読み込みます。登録済みの値は入力を省略できます。選択したサービスの Microsoft サインインを順番に完了してください。両方の収集には下記のモジュールを事前に導入します。

```dotenv
AUDIT_SERVICE=Both
AUDIT_TENANT_ID=対象テナントのGUID
AUDIT_EXCHANGE_UPN=admin@example.com
AUDIT_SHAREPOINT_ADMIN_URL=https://example-admin.sharepoint.com/
AUDIT_MAX_SITES=1000
```

`AUDIT_SERVICE` は `Both`、`Exchange`、`SharePoint` のいずれかです。空欄なら実行時に選びます。テナントID、UPN、管理URLは必要な項目だけ未設定時に入力します。サイト上限の既定値は1,000件です。PowerShellから明示的に引数を渡す場合は引数を優先します。

成果物は `audit-data/csv-日時-識別子/` に出力されます。アプリの各監査画面で取得元を「PowerShell取得（CSV）」に指定して取り込みます。

| CSV | 取り込み先 |
| --- | --- |
| `exchange/forwarding.csv` | メール転送監査 |
| `exchange/legacy.csv` | SMTP・レガシープロトコル（設定情報） |
| `sharepoint/sites.csv` | SharePointサイト |

`collection-status.csv` は実行結果の一覧です。`Partial` または `Failed` の場合は実行画面とサービス別の失敗・上限超過CSVを確認してください。片方の収集に失敗しても、もう片方の収集を試みます。EntraのサインインログやMFA登録レポートは、アプリのGraph取得または管理センターからのCSV出力を利用します。

## Exchange Online

最新版の ExchangeOnlineManagement を導入する場合は PowerShell 7.6 以上の新しいプロセスで次を実行します。PowerShell 7 が見つからない場合は `winget install --id Microsoft.PowerShell --exact` または公式の MSI でインストールしてください。モジュール取得には PowerShell Gallery への接続が必要です。[Windows への PowerShell 7 の導入](https://learn.microsoft.com/ja-jp/powershell/scripting/install/installing-powershell-on-windows)

```powershell
Install-Module ExchangeOnlineManagement -Scope CurrentUser
./scripts/Export-ExchangeAudit.ps1 -TenantId '対象テナントのUUID' -UserPrincipalName '監査担当者のUPN' -OutputDirectory './audit-data/exchange-run'
```

Microsoft の対話型サインインを完了した後、`forwarding.csv` と `legacy.csv` を対応する画面でインポートします。取得エラーは `scan-failures.csv` を確認します。実行ごとに新しい出力フォルダを指定してください。受信トレイルールは `Get-InboxRule` を実行できる Exchange RBAC が必要です。

[Exchange Online PowerShell に接続する](https://learn.microsoft.com/ja-jp/powershell/exchange/connect-to-exchange-online-powershell) · [Get-InboxRule](https://learn.microsoft.com/ja-jp/powershell/module/exchange/get-inboxrule)

## SharePoint 管理シェル

新しい Windows PowerShell 5.1 プロセスで実行します。管理URLと対象テナントIDの対応を管理センターで照合してから指定してください。

```powershell
Install-Module Microsoft.Online.SharePoint.PowerShell -Scope CurrentUser
./scripts/Export-SharePointSites.ps1 -TenantId '対象テナントのUUID' -AdminUrl 'https://example-admin.sharepoint.com/' -OutputDirectory './audit-data/sharepoint-run'
```

「SharePointサイト」のCSVインポートで取得元に「PowerShell取得（CSV）」を選び、`sites.csv` を読み込みます。`site-scan-status.csv` にはエラーと上限超過のサイトが出力されます。

[Get-SPOSite](https://learn.microsoft.com/en-us/powershell/module/microsoft.online.sharepoint.powershell/get-sposite)

SharePoint は既定ブラウザで接続します。対象アカウントでサインイン済みなら既存のブラウザセッションが使われることがあります。認証の追加要求はMicrosoft側のポリシーに従います。`SharePoint connected.` が出た後はサイト取得中です。Exchange Online の接続は別プロセス・別サービスで行います。
