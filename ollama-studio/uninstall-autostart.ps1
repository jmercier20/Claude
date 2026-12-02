# Stop Ollama Studio from starting automatically (does not delete any data).
Stop-ScheduledTask -TaskName "Ollama Studio" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Ollama Studio" -Confirm:$false
Write-Host "Removed. Your data folder is untouched."
Read-Host "Press Enter to close"
