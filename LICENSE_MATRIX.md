# ライセンスと期間

| 機能 | Free / Business Standard | P1 / Business Premium | P2 |
| --- | --- | --- | --- |
| Entra の既定のサインインログ保持 | 7日 | 30日 | 30日 |
| Graph サインインログと signInActivity | APIのプレミアム要件があるためCSVを使用 | テナント、ロール、同意に従い取得 | 同左 |
| MFA 登録レポート | APIとレポートの要件を確認し、管理センターで取得できる場合はCSVを使用 | ロール、同意に従い取得 | 同左 |
| Entra の恒久ディレクトリ割当 | ロールと同意に従い取得 | 同左 | 同左 |
| Exchange・Teams・SharePoint | 対象サービス契約、権限、リソース設定に依存 | 同左 | 同左 |
| Azure RBAC | Azure サブスクリプションとリソース権限に依存 | 同左 | 同左 |

メール利用レポートは D7・D30・D90・D180 を要求できます。サインインの日付入力は照会条件です。保持期間内の網羅性を実測できないため、Graph取得は一部取得として扱います。SKU一覧は確認材料であり、SKUの存在だけから個々の監査対象に対するアクセスを確定しません。

[Entra ID レポートの保持期間](https://learn.microsoft.com/ja-jp/entra/identity/monitoring-health/reference-reports-data-retention) · [signInActivity のライセンス要件](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0)
