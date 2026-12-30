param([string]$Studio = (Join-Path $PSScriptRoot '../../Companion-Marketing/Studio'))
$ErrorActionPreference = 'Stop'
$Studio = (Resolve-Path -LiteralPath $Studio).Path
$worker = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'sync.ps1')).Path
$shell = (Get-Command pwsh -ErrorAction Stop).Source
$action = New-ScheduledTaskAction -Execute $shell -Argument ('-NoProfile -NonInteractive -File "{0}" -Studio "{1}"' -f $worker,$Studio)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Companion Dashboard Sync' -Action $action -Trigger $trigger -Settings $settings -User ([Environment]::UserDomainName + '\' + [Environment]::UserName)
