[CmdletBinding()]
param(
  [ValidateSet('Both','Exchange','SharePoint')][string]$Service,
  [guid]$TenantId,
  [string]$UserPrincipalName,
  [uri]$AdminUrl,
  [ValidateRange(1,10000)][int]$MaxSites = 1000
)
$ErrorActionPreference = 'Stop'

function Read-AuditSettings([string]$Path) {
  $settings = @{}
  if (Test-Path -LiteralPath $Path -PathType Leaf) {
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
      if ($line -notmatch '^\s*(?:export\s+)?(AUDIT_(?:SERVICE|TENANT_ID|EXCHANGE_UPN|SHAREPOINT_ADMIN_URL|MAX_SITES))\s*=\s*(.*)$') { continue }
      $key = $Matches[1]
      $raw = $Matches[2]
      if ($raw -notmatch '^(?:"([^"]*)"|''([^'']*)''|([^#"'']*))\s*(?:#.*)?$') {
        throw "Invalid setting in .env: $key"
      }
      $settings[$key] = ("{0}{1}{2}" -f $Matches[1], $Matches[2], $Matches[3]).Trim()
    }
  }
  return $settings
}

. (Join-Path $PSScriptRoot 'Find-PowerShell7.ps1')

function Invoke-Collector($Name, $Engine, $ScriptName, $Arguments, $StatusFile, $ExpectedFiles) {
  $directory = Join-Path $runDirectory $Name
  $null = New-Item -ItemType Directory -Path $directory
  $state = 'Failed'
  $issues = $null
  $code = $null
  if ($Engine) {
    try {
      $script = Join-Path $PSScriptRoot $ScriptName
      Write-Host ("Starting {0} collection..." -f $Name)
      & $Engine -NoLogo -NoProfile -File $script -TenantId $tenantGuid.ToString('D') -OutputDirectory $directory @Arguments | Out-Host
      $code = $LASTEXITCODE
      if ($code -eq 0) {
        $status = Join-Path $directory $StatusFile
        if (Test-Path -LiteralPath $status -PathType Leaf) {
          $issues = @(Import-Csv -LiteralPath $status).Count
        }
        $missing = @($ExpectedFiles | Where-Object {
          -not (Test-Path -LiteralPath (Join-Path $directory $_) -PathType Leaf)
        })
        $state = if ($null -eq $issues -or $issues -gt 0 -or $missing.Count) { 'Partial' } else { 'Completed' }
      }
    } catch {
      Write-Warning $_.Exception.Message
    }
  } else {
    Write-Warning 'PowerShell 7 was not found. Install it with: winget install --id Microsoft.PowerShell --exact'
  }
  Write-Host ("{0}: {1}" -f $Name, $state)
  [pscustomobject]@{TenantId=$tenantGuid; Service=$Name; Status=$state; Issues=$issues; ExitCode=$code; Folder=$Name}
}

try {
  $projectRoot = Split-Path -Parent $PSScriptRoot
  $settings = Read-AuditSettings (Join-Path $projectRoot '.env')
  if (-not $PSBoundParameters.ContainsKey('Service') -and $settings.AUDIT_SERVICE) {
    $Service = $settings.AUDIT_SERVICE
    if ($Service -notin 'Both','Exchange','SharePoint') { throw 'AUDIT_SERVICE must be Both, Exchange, or SharePoint.' }
  }
  if (-not $Service) {
    $choice = Read-Host '1=Exchange and SharePoint, 2=Exchange only, 3=SharePoint only [1]'
    $Service = switch ($choice.Trim()) {
      '' {'Both'}
      '1' {'Both'}
      '2' {'Exchange'}
      '3' {'SharePoint'}
      default {throw 'Choose 1, 2, or 3.'}
    }
  }
  $tenantGuid = [guid]::Empty
  if ($PSBoundParameters.ContainsKey('TenantId')) {
    $tenantGuid = $TenantId
  } else {
    $entered = $settings.AUDIT_TENANT_ID
    if (-not $entered) { $entered = Read-Host 'Microsoft Entra tenant ID (GUID)' }
    if (-not [guid]::TryParse($entered, [ref]$tenantGuid)) { throw 'Enter a valid Microsoft Entra tenant ID (GUID).' }
  }
  if ($tenantGuid -eq [guid]::Empty) { throw 'Enter a non-zero tenant ID.' }
  $exchange = $Service -in 'Both','Exchange'
  $sharePoint = $Service -in 'Both','SharePoint'
  if ($exchange) {
    if (-not $PSBoundParameters.ContainsKey('UserPrincipalName')) { $UserPrincipalName = $settings.AUDIT_EXCHANGE_UPN }
    if (-not $UserPrincipalName) { $UserPrincipalName = (Read-Host 'Exchange audit account UPN').Trim() }
    if ($UserPrincipalName -notmatch '^[\p{L}\p{N}._%+!#~-]+@[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+$') {
      throw 'Enter a valid Exchange account UPN.'
    }
  }
  if ($sharePoint) {
    if (-not $PSBoundParameters.ContainsKey('AdminUrl') -and $settings.AUDIT_SHAREPOINT_ADMIN_URL) {
      $AdminUrl = [uri]$settings.AUDIT_SHAREPOINT_ADMIN_URL
    }
    if (-not $AdminUrl) { $AdminUrl = [uri](Read-Host 'SharePoint admin URL (https://example-admin.sharepoint.com)').Trim() }
    if (-not $AdminUrl.IsAbsoluteUri -or $AdminUrl.AbsoluteUri -notmatch '^https://[a-z0-9-]+-admin\.sharepoint\.com/$') {
      throw 'Enter the HTTPS SharePoint admin URL for the target tenant.'
    }
    if (-not $PSBoundParameters.ContainsKey('MaxSites') -and $settings.AUDIT_MAX_SITES) {
      if (-not [int]::TryParse($settings.AUDIT_MAX_SITES, [ref]$MaxSites) -or $MaxSites -lt 1 -or $MaxSites -gt 10000) {
        throw 'AUDIT_MAX_SITES must be an integer from 1 to 10000.'
      }
    }
  }
  Write-Host ("Tenant: {0} / Service: {1}" -f $tenantGuid, $Service)
  $root = Join-Path $projectRoot 'audit-data'
  $null = New-Item -ItemType Directory -Path $root -Force
  $runId = [guid]::NewGuid().ToString('N').Substring(0,8)
  $runDirectory = Join-Path $root ('csv-{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $runId)
  $null = New-Item -ItemType Directory -Path $runDirectory
  $results = @(
    if ($exchange) {
      Invoke-Collector 'exchange' (Find-PowerShell7) 'Export-ExchangeAudit.ps1' @('-UserPrincipalName',$UserPrincipalName) 'scan-failures.csv' @('forwarding.csv','legacy.csv')
    }
    if ($sharePoint) {
      $engine = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      Invoke-Collector 'sharepoint' $engine 'Export-SharePointSites.ps1' @('-AdminUrl',$AdminUrl.AbsoluteUri,'-MaxSites',$MaxSites) 'site-scan-status.csv' @('sites.csv')
    }
  )
  $results | Export-Csv -LiteralPath (Join-Path $runDirectory 'collection-status.csv') -Encoding UTF8 -NoTypeInformation
  Write-Host ("Output folder: {0}" -f $runDirectory)
  if ($results.Status -contains 'Failed') { exit 1 }
  if ($results.Status -contains 'Partial') { exit 2 }
  exit 0
} catch {
  Write-Host $_.Exception.Message -ForegroundColor Red
  exit 1
}
