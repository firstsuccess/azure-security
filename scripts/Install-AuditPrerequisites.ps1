[CmdletBinding()]
param([ValidateSet('Both','Exchange','SharePoint')][string]$Service = 'Both')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Find-PowerShell7.ps1')
$failed = $false

if ($Service -in 'Both','SharePoint') {
  Write-Host 'Checking SharePoint Online Management Shell...'
  try {
    $module = 'Microsoft.Online.SharePoint.PowerShell'
    if (-not (Get-Module -ListAvailable -Name $module)) {
      Install-Module -Name $module -Repository PSGallery -Scope CurrentUser -ErrorAction Stop
    }
    Import-Module $module -ErrorAction Stop
    $null = Get-Command Connect-SPOService -ErrorAction Stop
    Write-Host 'SharePoint: Ready.'
  } catch {
    $failed = $true
    Write-Warning ("SharePoint: {0}" -f $_.Exception.Message)
  }
}

if ($Service -in 'Both','Exchange') {
  Write-Host 'Checking Exchange Online PowerShell...'
  try {
    $engine = Find-PowerShell7
    if (-not $engine) {
      $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
      if (-not $winget) {
        throw 'WinGet is unavailable. Install PowerShell 7.6+ using the official MSI: https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows'
      }
      & $winget.Source install --id Microsoft.PowerShell --exact --source winget | Out-Host
      if ($LASTEXITCODE -ne 0) { throw "PowerShell 7 installation failed (WinGet exit code $LASTEXITCODE)." }
      $engine = Find-PowerShell7
      if (-not $engine) { throw 'PowerShell 7 is not yet visible. Open a new terminal and run setup again.' }
    }
    & $engine -NoLogo -NoProfile -Command {
      $ErrorActionPreference = 'Stop'
      try {
        $module = 'ExchangeOnlineManagement'
        if (-not (Get-Module -ListAvailable -Name $module)) {
          if ($PSVersionTable.PSVersion -lt [version]'7.6') {
            throw 'Update to PowerShell 7.6 or later to install the current Exchange module.'
          }
          Install-Module -Name $module -Repository PSGallery -Scope CurrentUser -ErrorAction Stop
        }
        Import-Module $module -ErrorAction Stop
        $null = Get-Command Connect-ExchangeOnline -ErrorAction Stop
      } catch {
        Write-Host $_.Exception.Message
        exit 1
      }
      exit 0
    } | Out-Host
    if ($LASTEXITCODE -ne 0) { throw 'Exchange setup did not complete. See the message above.' }
    Write-Host 'Exchange: Ready.'
  } catch {
    $failed = $true
    Write-Warning ("Exchange: {0}" -f $_.Exception.Message)
  }
}

if ($failed) { exit 1 }
Write-Host 'Setup complete. Run EXPORT_AUDIT_CSV.bat to collect CSV files.'
exit 0
