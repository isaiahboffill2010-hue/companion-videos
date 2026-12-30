param(
  [string]$Studio = (Join-Path $PSScriptRoot '../../Companion-Marketing/Studio'),
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$Studio = (Resolve-Path -LiteralPath $Studio).Path
$entry = Join-Path $PSScriptRoot 'sync.mjs'
if ($CheckOnly) {
    node $entry $Studio --check-only
} else {
    $envFile = Join-Path $Studio '../Creative-Director/.env.local'
    node --env-file="$envFile" $entry $Studio
}
