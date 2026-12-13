param(
  [switch]$SkipTests,
  [switch]$SkipInstaller
)

$extra = @()
if ($SkipTests) { $extra += "--skip-tests" }
if ($SkipInstaller) { $extra += "--skip-installer" }

Write-Host "[SNote Auto-Build] Starting distribution build..." -ForegroundColor Cyan
node scripts/build-all.mjs @extra
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
