param([switch]$AtStartup, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$taskName = 'Land Radar Background Services'
if ($Uninstall) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output 'Auto-start removed. PostgreSQL and application data were not changed.'
    exit
}
$repoRoot = Split-Path -Parent $PSScriptRoot
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$worker = Join-Path $PSScriptRoot 'run-background.mjs'
$powershellExecutable = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
# Invoke the executable directly without changing Windows script execution policy.
$command = "& '" + $nodeExecutable.Replace("'", "''") + "' '" + $worker.Replace("'", "''") + "'; exit `$LASTEXITCODE"
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
$action = New-ScheduledTaskAction -Execute $powershellExecutable -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' + $encoded) -WorkingDirectory $repoRoot
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
if ($AtStartup) {
    # S4U needs no saved password. It retains this user's local config/browser profile.
    $triggers = @(New-ScheduledTaskTrigger -AtStartup; New-ScheduledTaskTrigger -AtLogOn -User $identity)
    $principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType S4U -RunLevel Limited
} else {
    $triggers = @(New-ScheduledTaskTrigger -AtLogOn -User $identity)
    $principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
}
# Repetition restores the supervisor even if it exits cleanly. Running instances are ignored.
$recovery = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$triggers += $recovery
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Description 'Run Land Radar and its public Quick Tunnel; restore exited processes and record the current public URL.' -Force -ErrorAction Stop | Out-Null
Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
Write-Output ('Installed: ' + $taskName + $(if ($AtStartup) { ' (boot, before login)' } else { ' (Windows user login)' }))
Write-Output ('Current public URL: ' + (Join-Path $repoRoot 'server\data\public-url.txt'))
