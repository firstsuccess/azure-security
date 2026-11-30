# アクセス許可と管理者ロール

この実装は委任アクセスを使用します。機能の初回取得時に対応するスコープを要求し、取得時にはユーザー自身のロールとリソースアクセスも評価されます。テナントの同意ポリシーが追加要件を課す場合があります。

| 機能 | 委任アクセス許可 | ロール・アクセス | 管理者同意 | CSV |
| --- | --- | --- | --- | --- |
| ログイン | User.Read | 職場または学校アカウント | 通常不要 | — |
| サインイン、旧来プロトコル | AuditLog.Read.All | Reports Reader などAPIがサポートするロール | 必要 | 可 |
| 休眠ユーザー | User.Read.All、AuditLog.Read.All | サインイン活動を読み取れるロール | 必要 | 可 |
| メール利用 | Reports.Read.All | Reports Reader 等 | 必要 | 可 |
| Exchange 転送・構成 | Exchange Online PowerShell の対話型ログイン | 各 Get コマンドレットを実行できる Exchange RBAC | Exchange 側で付与 | 可 |
| Entra ロール | RoleManagement.Read.Directory | Directory Readers 等 | 必要 | 可 |
| PIM アクティブ / 適格 | RoleAssignmentSchedule.Read.Directory / RoleEligibilitySchedule.Read.Directory | Global Reader、Security Reader、Privileged Role Administrator 等 | 必要 | 未対応 |
| Azure RBAC | Azure Service Management の user_impersonation | サブスクリプション読み取りと Microsoft.Authorization/roleAssignments/read | ポリシーによる | 未対応 |
| Teams | Team.ReadBasic.All | テナントの Teams を参照できる職場アカウント | 権限と同意ポリシーによる | 可 |
| SharePoint 検索 | Sites.Read.All | 呼び出しユーザーのサイト可視範囲 | 権限と同意ポリシーによる | 可 |
| 項目の共有権限 | Files.Read.All | 呼び出しユーザーの対象項目へのアクセス | 権限と同意ポリシーによる | 可 |
| MFA 登録レポート | AuditLog.Read.All | Reports Reader 等 | 必要 | 可 |
| セキュリティ既定値 | Policy.Read.All | テナントのポリシー読み取り権限 | 必要 | 未対応 |
| SharePoint 管理シェル | 管理シェルの対話型ログイン | SharePoint 管理者とサイトコレクションの必要権限 | サービス側で付与 | 可 |
| SKU 一覧 | LicenseAssignment.Read.All | ライセンス情報を読み取れるロール | 必要 | — |

[Microsoft Graph permissions reference](https://learn.microsoft.com/en-us/graph/permissions-reference)
