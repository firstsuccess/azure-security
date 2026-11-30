function Find-PowerShell7 {
  $command = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($command) { return $command.Source }
  foreach ($base in @($env:ProgramW6432, $env:ProgramFiles)) {
    if (-not $base) { continue }
    $candidate = Join-Path $base 'PowerShell\7\pwsh.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  }
}
