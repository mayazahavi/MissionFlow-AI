param(
  [ValidatePattern('^[a-zA-Z0-9-]+$')]
  [string]$ReportPrefix = 'live-smoke'
)

$ErrorActionPreference = 'Stop'
$env:MISSIONFLOW_E2E_ROUND4 = '1'
$env:MISSIONFLOW_E2E_LIVE_AI = '1'
Push-Location (Split-Path $PSScriptRoot)
try {
  $runs = @('LIVE-SIM-0[123]', 'LIVE-SIM-0[45]', 'LIVE-SIM-0[68]', 'LIVE-SIM-07')
  $failed = $false
  for ($index = 0; $index -lt $runs.Count; $index++) {
    $name = "$ReportPrefix-$($index + 1)"
    $env:MISSIONFLOW_E2E_REPORT_SUFFIX = $name
    & node node_modules/@playwright/test/cli.js test e2e/qa-round4-simulations.spec.ts --project chromium --grep $runs[$index] --output "test-results/round4-$name"
    $failed = $failed -or $LASTEXITCODE -ne 0
    if ($index + 1 -lt $runs.Count) { Start-Sleep -Seconds 60 }
  }
  if ($failed) { exit 1 }
} finally { Pop-Location }
