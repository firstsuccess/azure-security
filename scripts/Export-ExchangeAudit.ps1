[CmdletBinding()]
param([Parameter(Mandatory)][guid]$TenantId,[Parameter(Mandatory)][string]$UserPrincipalName,[Parameter(Mandatory)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
if (-not (Get-Module -ListAvailable -Name ExchangeOnlineManagement)) {
  throw 'In PowerShell 7, run: Install-Module ExchangeOnlineManagement -Scope CurrentUser'
}
Import-Module ExchangeOnlineManagement
$null = New-Item -ItemType Directory -Force -Path $OutputDirectory
$rows = [System.Collections.Generic.List[object]]::new()
$failures = [System.Collections.Generic.List[object]]::new()
function Fail($Kind,$Target) {
  $failures.Add([pscustomobject]@{TenantId=$TenantId; Kind=$Kind; Target=$Target})
}
function Attempt($Kind,[scriptblock]$Work) {
  try { & $Work } catch { Fail $Kind 'Organization' }
}
function Add-Finding($Source,$Value,$Route,$Action,$Rule,$Enabled,$Priority,$Description,$Delivery,$Type) {
  foreach ($raw in @($Value)) {
    if (-not $raw) { continue }
    $destination = [string]$raw
    $match = [regex]::Match($destination,'(?i)[a-z0-9._%+!-]+@[a-z0-9.-]+\.[a-z]{2,}')
    $direction = 'unknown'
    if ($match.Success) {
      $destination = $match.Value
      if ($domains -contains ($destination -split '@')[-1]) { $direction = 'internal' }
      elseif ($domains.Count -gt 0) { $direction = 'external' }
    }
    $rows.Add([pscustomobject]@{TenantId=$TenantId; sourceAddress=$Source; destination=$destination;
      direction=$direction; route=$Route; action=$Action; rule=$Rule; enabled=$Enabled; priority=$Priority;
      conditions=$Description; delivery=$Delivery; type=$Type})
  }
}
if (@(Get-ConnectionInformation | Where-Object State -eq 'Connected').Count) { throw 'Start a fresh PowerShell session.' }
Connect-ExchangeOnline -UserPrincipalName $UserPrincipalName -ShowBanner:$false
try {
  $connections = @(Get-ConnectionInformation | Where-Object State -eq 'Connected')
  if ($connections.Count -ne 1 -or $connections[0].TenantID -ne $TenantId) { throw 'Exchange tenant could not be verified.' }
  $domains = @()
  try { $domains = @(Get-AcceptedDomain | ForEach-Object { [string]$_.DomainName }) }
  catch { Fail 'AcceptedDomain' 'Organization' }
  Attempt 'Mailbox' {
    foreach ($mailbox in Get-EXOMailbox -ResultSize Unlimited -Properties ForwardingAddress,ForwardingSmtpAddress,DeliverToMailboxAndForward) {
      $source = [string]$mailbox.PrimarySmtpAddress
      $type = [string]$mailbox.RecipientTypeDetails
      $destination = $mailbox.ForwardingSmtpAddress
      if ($mailbox.ForwardingAddress) {
        try {
          $recipient = Get-Recipient -Identity $mailbox.ForwardingAddress
          $destination = if ($recipient.ExternalEmailAddress) { $recipient.ExternalEmailAddress } else { $recipient.PrimarySmtpAddress }
        } catch { Fail 'ResolveRecipient' $source; $destination = $mailbox.ForwardingAddress }
      }
      Add-Finding $source $destination mailbox forward 'Mailbox / OWA' $true $null $null $mailbox.DeliverToMailboxAndForward $type
      try {
        foreach ($rule in Get-InboxRule -Mailbox $source -IncludeHidden) {
          foreach ($action in 'ForwardTo','ForwardAsAttachmentTo','RedirectTo') {
            Add-Finding $source $rule.$action inbox $action $rule.Name $rule.Enabled $rule.Priority $rule.Description $null $type
          }
        }
      } catch { Fail 'InboxRule' $source }
    }
  }
  Attempt 'TransportRule' {
    foreach ($rule in Get-TransportRule -ResultSize Unlimited) {
      foreach ($action in 'RedirectMessageTo','AddToRecipients','CopyTo','BlindCopyTo') {
        Add-Finding 'Organization rule' $rule.$action transport $action $rule.Name ($rule.State -eq 'Enabled') $rule.Priority $rule.Description $null 'Transport rule'
      }
    }
  }
  Attempt 'MailContact' {
    foreach ($entry in Get-MailContact -ResultSize Unlimited) {
      Add-Finding $entry.PrimarySmtpAddress $entry.ExternalEmailAddress contact route $entry.DisplayName $null $null $null $null 'Mail contact'
    }
  }
  Attempt 'MailUser' {
    foreach ($entry in Get-MailUser -ResultSize Unlimited) {
      Add-Finding $entry.PrimarySmtpAddress $entry.ExternalEmailAddress mailUser route $entry.DisplayName $null $null $null $null 'Mail user'
    }
  }
  Attempt 'OutboundConnector' {
    foreach ($entry in Get-OutboundConnector) {
      Add-Finding 'Organization routing' $entry.SmartHosts connector route $entry.Name $entry.Enabled $null ($entry.RecipientDomains -join ', ') $null 'Outbound connector'
    }
  }
  Attempt 'ProtocolConfig' {
    $org = Get-TransportConfig
    Get-CASMailbox -ResultSize Unlimited | ForEach-Object {
      $setting = $_.SmtpClientAuthenticationDisabled
      $effective = if ($null -eq $setting) { $org.SmtpClientAuthenticationDisabled } else { $setting }
      [pscustomobject]@{TenantId=$TenantId; upn=[string]$_.PrimarySmtpAddress;
        smtpEnabled=if ($null -ne $setting) {-not $setting}; popEnabled=$_.PopEnabled; imapEnabled=$_.ImapEnabled;
        effective=if ($null -ne $effective) {if ($effective) {'SMTP AUTH disabled'} else {'SMTP AUTH enabled by configuration'}}}
    } | Export-Csv -LiteralPath (Join-Path $OutputDirectory 'legacy.csv') -Encoding utf8BOM
  }
  $rows | Export-Csv -LiteralPath (Join-Path $OutputDirectory 'forwarding.csv') -Encoding utf8BOM
  $failures | Export-Csv -LiteralPath (Join-Path $OutputDirectory 'scan-failures.csv') -Encoding utf8BOM
} finally { Disconnect-ExchangeOnline -Confirm:$false }
