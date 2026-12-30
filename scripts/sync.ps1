param(
  [string]$Studio = (Join-Path $PSScriptRoot '../../Companion-Marketing/Studio'),
  [switch]$CheckOnly,
    [string]$Video,
    [string]$Title,
    [string]$Description,
    [string]$Job,
    [string]$VideoId
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$Studio = (Resolve-Path -LiteralPath $Studio).Path
$entry = Join-Path $PSScriptRoot 'sync.mjs'
if ($CheckOnly) {
    node $entry $Studio --check-only
} else {
    $envFile = Join-Path $Studio '../Creative-Director/.env.local'
    if ($Video) {
        node --env-file="$envFile" $entry $Studio --register $Video $VideoId $Title $Description
    } elseif ($Job) {
        node --env-file="$envFile" $entry $Studio --job $Job
    } else {
        node --env-file="$envFile" $entry $Studio
    }
}
