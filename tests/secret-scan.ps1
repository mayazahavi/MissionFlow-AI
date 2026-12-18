param([switch] $SelfTest)

$ErrorActionPreference = 'Stop'
$patterns = @('\bAIza[0-9A-Za-z_-]{30,}', '\bsk-(proj-)?[0-9A-Za-z_-]{20,}',
  '(?i)\bVITE_[A-Z_]*(?:GEMINI|OPENAI|JWT)[A-Z_]*(?:KEY|SECRET|TOKEN)\s*=')
$arguments = @('--files-with-matches', '--text', '--no-ignore', '--color', 'never')
foreach ($pattern in $patterns) { $arguments += @('--regexp', $pattern) }

function Assert-NoSecretPattern($paths, $scope) {
  for ($offset = 0; $offset -lt $paths.Count; $offset += 50) {
    $last = [Math]::Min($offset + 49, $paths.Count - 1)
    $chunk = @($paths[$offset..$last])
    $matched = @(rg @arguments -- @chunk)
    if ($LASTEXITCODE -eq 0) { throw "Potential secret pattern in $scope. Paths: $($matched -join ', ')" }
    if ($LASTEXITCODE -ne 1) { throw "Could not scan $scope." }
  }
}

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  $tracked = @(git -c core.quotepath=false ls-files)
  if ($LASTEXITCODE -ne 0) { throw 'Could not inventory tracked files.' }
  if ($tracked -match '(^|/)\.env(?:\.|$)' | Where-Object { $_ -notmatch '\.(?:example|sample|template)$' }) {
    throw 'A local environment file is tracked.'
  }
  git check-ignore -q backend/.env
  if ($LASTEXITCODE -ne 0) { throw 'backend/.env is not ignored.' }

  $new = @(git -c core.quotepath=false ls-files --others --exclude-standard)
  if ($LASTEXITCODE -ne 0) { throw 'Could not inventory untracked source files.' }
  $files = @($tracked + $new | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Sort-Object -Unique)
  Assert-NoSecretPattern $files 'workspace files'

  $assets = @()
  if (Test-Path frontend/dist) {
    $assets = @(Get-ChildItem -LiteralPath frontend/dist -File -Recurse | Select-Object -ExpandProperty FullName)
    Assert-NoSecretPattern $assets 'built frontend assets'
  }

  $messages = @(git log --all --format='%B')
  if ($LASTEXITCODE -ne 0) { throw 'Could not read local commit messages.' }
  foreach ($pattern in $patterns) {
    if ($messages -match $pattern) { throw 'Potential secret pattern in local commit messages.' }
  }

  if ($SelfTest) {
    $canary = Join-Path ([System.IO.Path]::GetTempPath()) ('missionflow-secret-check-' + [Guid]::NewGuid() + '.txt')
    try {
      Set-Content -LiteralPath $canary -Value ('AIza' + ('x' * 35))
      rg @arguments -- $canary | Out-Null
      if ($LASTEXITCODE -ne 0) { throw 'The provider-format canary was not detected.' }
      Set-Content -LiteralPath $canary -Value 'KEYNOTE-ROOM-2027'
      rg @arguments -- $canary | Out-Null
      if ($LASTEXITCODE -ne 1) { throw 'An ordinary identifier matched a secret pattern.' }
      Write-Output 'Disposable positive and negative scanner checks passed.'
    } finally { Remove-Item -LiteralPath $canary -ErrorAction SilentlyContinue }
  }
  Write-Output "No credential patterns matched in $($files.Count) workspace files, $($assets.Count) built assets or local commit messages."
} finally { Pop-Location }
