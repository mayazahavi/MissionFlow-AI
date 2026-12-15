param(
  [ValidateSet('w1', 'w2', 'w3-delay', 'w3-equipment', 'w4-english', 'w4-hebrew')]
  [string[]]$Batches = @('w1', 'w2', 'w3-delay', 'w3-equipment', 'w4-english', 'w4-hebrew'),
  [ValidatePattern('^[a-zA-Z0-9-]+$')]
  [string]$Run = 'live',
  [ValidatePattern('^(0[1-9]|10)(,(0[1-9]|10))*$')]
  [string]$Cases
)

$ErrorActionPreference = 'Stop'
$env:MISSIONFLOW_E2E_ROUND5 = '1'
$env:MISSIONFLOW_E2E_LIVE_AI = '1'
$groups = @{
  'w1' = 'LIVE-R5-0[12]'
  'w2' = 'LIVE-R5-0[34]'
  'w3-delay' = 'LIVE-R5-05'
  'w3-equipment' = 'LIVE-R5-0[69]'
  'w4-english' = 'LIVE-R5-0[78]'
  'w4-hebrew' = 'LIVE-R5-10'
}

Push-Location (Split-Path $PSScriptRoot)
try {
  $failed = $false
  $data = (Resolve-Path '../backend/data').Path
  for ($index = 0; $index -lt $Batches.Count; $index++) {
    $batch = $Batches[$index]
    $suffix = "$Run-$batch"
    $env:MISSIONFLOW_E2E_REPORT_SUFFIX = $suffix
    $name = "missionflow-playwright-round5-$suffix-$([guid]::NewGuid().ToString('N')).db"
    $env:MISSIONFLOW_E2E_DATABASE_PATH = Join-Path $data $name
    Write-Output "Round 5 Gemini batch $batch uses isolated database $name"
    $grep = $groups[$batch]
    if ($Cases) {
      $grep = (($Cases -split ',') | ForEach-Object { "LIVE-R5-$_" } | Where-Object { $_ -match $groups[$batch] }) -join '|'
      if (!$grep) { continue }
    }
    & node node_modules/@playwright/test/cli.js test e2e/qa-round5-language.spec.ts --project chromium --grep $grep --output "test-results/round5-$suffix"
    $failed = $failed -or $LASTEXITCODE -ne 0
    if ($index + 1 -lt $Batches.Count) { Start-Sleep -Seconds 65 }
  }
  if ($failed) { exit 1 }
} finally { Pop-Location }
