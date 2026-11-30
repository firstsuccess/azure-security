# Run in a fresh Windows PowerShell 5.1 process.
[CmdletBinding()]
param(
  [Parameter(Mandatory)][guid]$TenantId,
  [Parameter(Mandatory)][uri]$AdminUrl,
  [Parameter(Mandatory)][string]$OutputDirectory,
  [ValidateRange(1,10000)][int]$MaxSites = 1000
)
$ErrorActionPreference = 'Stop'
if ($AdminUrl.Scheme -ne 'https' -or $AdminUrl.Host -notmatch '^[a-z0-9-]+-admin\.sharepoint\.com$' -or
    $AdminUrl.AbsolutePath -ne '/' -or $AdminUrl.UserInfo -or $AdminUrl.Query -or $AdminUrl.Fragment -or -not $AdminUrl.IsDefaultPort) {
  throw 'Use the HTTPS SharePoint admin URL for the target tenant.'
}
if (-not (Get-Module -ListAvailable -Name Microsoft.Online.SharePoint.PowerShell)) {
  throw 'In Windows PowerShell 5.1, run: Install-Module Microsoft.Online.SharePoint.PowerShell -Scope CurrentUser'
}
Import-Module Microsoft.Online.SharePoint.PowerShell
$connect = Get-Command Connect-SPOService -ErrorAction Stop
if (-not $connect.Parameters.ContainsKey('UseSystemBrowser')) {
  throw 'Update the SharePoint Online Management Shell in Windows PowerShell 5.1: Update-Module Microsoft.Online.SharePoint.PowerShell'
}
$null = New-Item -ItemType Directory -Force -Path $OutputDirectory
Write-Host 'Connecting to SharePoint through the default browser. An existing Microsoft session may be used automatically.'
Connect-SPOService -Url $AdminUrl.AbsoluteUri -UseSystemBrowser $true
try {
  Write-Host 'SharePoint connected. Requesting the site list...'
  $failures = [System.Collections.Generic.List[object]]::new()
  $count = 0
  Get-SPOSite -Limit All | ForEach-Object {
    $entry = $_
    $count++
    if ($count -eq 1 -or $count % 25 -eq 0) {
      Write-Host ("SharePoint sites enumerated: {0} (detail limit: {1})" -f $count, $MaxSites)
    }
    if ($count -le $MaxSites) {
      try {
        $site = Get-SPOSite -Identity $entry.Url
        [pscustomobject]@{TenantId=$TenantId; name=$site.Title; url=$site.Url; owner=$site.Owner;
          type=$site.Template; groupId=$site.GroupId; sharingCapability=$site.SharingCapability;
          storageMB=$site.StorageUsageCurrent}
      } catch {
        $failures.Add([pscustomobject]@{TenantId=$TenantId; Url=$entry.Url; Status='Failed'})
      }
    } else {
      $failures.Add([pscustomobject]@{TenantId=$TenantId; Url=$entry.Url; Status='NotScanned'})
    }
  } | Export-Csv -LiteralPath (Join-Path $OutputDirectory 'sites.csv') -NoTypeInformation -Encoding utf8
  $failures | Export-Csv -LiteralPath (Join-Path $OutputDirectory 'site-scan-status.csv') -NoTypeInformation -Encoding utf8
  Write-Host ("SharePoint export finished. Sites enumerated: {0}, failed or skipped: {1}." -f $count, $failures.Count)
} finally {
  Disconnect-SPOService
}
