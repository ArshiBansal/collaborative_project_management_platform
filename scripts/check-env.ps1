$required = @(
  "DATABASE_URL",
  "JWT_ACCESS_SECRET",
  "APP_ORIGIN",
  "API_PORT"
)

$envPath = Join-Path (Split-Path -Parent $PSScriptRoot) ".env"
if (-not (Test-Path $envPath)) {
  Write-Error "Missing .env. Copy .env.example to .env and set local values."
  exit 1
}

$defined = Get-Content $envPath | Where-Object { $_ -match "^\s*([A-Z_]+)=" } |
  ForEach-Object { [regex]::Match($_, "^\s*([A-Z_]+)=").Groups[1].Value }
$missing = $required | Where-Object { $_ -notin $defined }
if ($missing.Count -gt 0) {
  Write-Error "Missing required .env entries: $($missing -join ', ')"
  exit 1
}

Write-Output "Required environment variable names are present."
