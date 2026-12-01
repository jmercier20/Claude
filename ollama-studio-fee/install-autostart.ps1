# Fee Studio - start automatically (in the background, no window) every time you log in to Windows.
# Creates a Task Scheduler entry named "Fee Studio". Remove it with uninstall-autostart.ps1.
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$py = Join-Path $dir ".venv\Scripts\pythonw.exe"
if (!(Test-Path $py)) { $py = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source }
if (!$py) { Write-Host "Run install.bat first."; Read-Host "Press Enter"; exit 1 }
$action   = New-ScheduledTaskAction -Execute $py -Argument "server.py" -WorkingDirectory $dir
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "Fee Studio" -Action $action -Trigger $trigger -Settings $settings -Description "Fee Studio on http://localhost:9100 (log: data\server.log)" -Force | Out-Null
Start-ScheduledTask -TaskName "Fee Studio"
Write-Host "Fee Studio will now start automatically when you log in. It is starting now: http://localhost:9100"
Read-Host "Press Enter to close"
