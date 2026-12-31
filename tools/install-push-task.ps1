<#
  install-push-task.ps1 — run ONCE in a normal PowerShell window (no admin needed):

    powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\jfwea\GitHub\rtb-marketing-projects\tools\install-push-task.ps1"

  Replaces the old "RTB Daily Brief Push" task with one that:
    - fires weekdays at 09:15 and repeats every 15 min until 13:00
    - catches up if the PC was asleep/off at trigger time (StartWhenAvailable)
    - runs on battery, and wakes the PC if it's asleep
  Then runs the push once immediately as a test and prints the last log lines.
#>

$TaskName = 'RTB Daily Brief Push'
$Script   = 'C:\Users\jfwea\GitHub\rtb-marketing-projects\tools\push-daily-brief.ps1'
$LogFile  = 'C:\Users\jfwea\OneDrive\Desktop\CLAUDE\RTB PROJECTS\News\_state\push-log.txt'

Write-Host "Existing task (if any):"
schtasks /query /tn $TaskName /v /fo list 2>&1 | Select-String 'Status|Last Run Time|Last Result|Next Run Time|Task To Run|Logon Mode'

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

$action  = New-ScheduledTaskAction -Execute 'powershell.exe' `
           -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Script`""
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday,Tuesday,Wednesday,Thursday,Friday -At 9:15am
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At 9:15am `
           -RepetitionInterval (New-TimeSpan -Minutes 15) `
           -RepetitionDuration (New-TimeSpan -Hours 3 -Minutes 45)).Repetition
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun `
           -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
           -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Pushes staged RTB daily/weekly briefs to GitHub so the Teams workflow fires.' | Out-Null

Write-Host "`nRegistered. Next run:"
(Get-ScheduledTaskInfo -TaskName $TaskName).NextRunTime

Write-Host "`nRunning once now as a test..."
Start-ScheduledTask -TaskName $TaskName
Start-Sleep -Seconds 20
Write-Host "`nLast log lines:"
Get-Content $LogFile -Tail 8
