# Stop Fee Studio from starting automatically (does not delete any data).
Stop-ScheduledTask -TaskName "Fee Studio" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Fee Studio" -Confirm:$false
Write-Host "Removed. Your data folder is untouched."
Read-Host "Press Enter to close"
