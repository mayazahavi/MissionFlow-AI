$patterns = @('\bAIza[0-9A-Za-z_-]{30,}', '\bsk-(proj-)?[0-9A-Za-z_-]{20,}')
foreach ($pattern in $patterns) {
  rg --files-with-matches --regexp $pattern --glob '!*.md' --glob '!*.png' --glob '!*.pdf' --glob '!.env*' backend frontend/src tests
  if ($LASTEXITCODE -eq 0) { throw 'Potential secret material in the source files listed above.' }
  if ($LASTEXITCODE -gt 1) { throw 'Could not scan source files.' }
  if (Test-Path frontend/dist) {
    rg --files-with-matches --no-ignore --regexp $pattern --glob '*.js' --glob '*.html' frontend/dist
    if ($LASTEXITCODE -eq 0) { throw 'Potential secret material in the built assets listed above.' }
    if ($LASTEXITCODE -gt 1) { throw 'Could not scan frontend assets.' }
  }
}
if (git ls-files -- backend/.env frontend/.env frontend/.env.local .env) { throw 'A local environment file is tracked.' }
git check-ignore -q backend/.env
if ($LASTEXITCODE -ne 0) { throw 'backend/.env is not ignored.' }
Write-Output 'No provider key patterns matched in scanned source and built assets. Local environment files are untracked.'
