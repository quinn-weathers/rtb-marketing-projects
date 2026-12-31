<#
  push-daily-brief.ps1  (v3, 2026-10-15)
  -------------------------------------------------------------------------
  Pushes the staged RTB briefs so the Teams Actions fire.

  WHAT CHANGED IN v3
  - ALREADY-PUBLISHED CLEANUP: before pulling, any untracked or modified file
    under the brief folders that is byte-identical (ignoring CR/LF) to the
    version already on origin/main is cleared locally, so the pull can't fail
    with "untracked working tree files would be overwritten". This happens when
    the Chrome fallback task publishes an edition before this script does.
  - COMMIT MESSAGE: the daily push now uses "Daily brief YYYY-MM-DD + Teams card",
    the exact title the Chrome fallback task checks for, so the two paths never
    both publish (and never both post to Teams) on the same day.

  The Claude scheduled briefs can only STAGE files into this clone; a push is
  what triggers the Teams workflow. This script does the push from Windows.

  WHAT CHANGED IN v2 (why v1 stalled after 09/21)
  - v1 ran ONCE at 09:45. The brief often finishes later than that, so the
    single run found nothing and never retried. v2 is registered to repeat
    every 15 min from 09:15 to 13:00 on weekdays (see install-push-task.ps1).
    Repeating is safe: the duplicate guard below makes every run after a
    successful push a no-op.
  - SETTLE GUARD: skips the run if any brief file changed in the last
    $SettleMinutes, so it never pushes a half-written edition.
  - CONSISTENCY GUARD: if the daily Teams card changed, index.html must carry
    the same date as the card. Otherwise it waits for the next repetition
    rather than posting a card that links to yesterday's page.
  - STALE-LOCK CLEANUP: removes .git\index.lock if older than 10 minutes
    (left behind by the Cowork sandbox, which cannot delete files on the mount).
  - Lives in the GitHub folder, not OneDrive, so it can't go cloud-only.

  Authentication: Git Credential Manager (same credential as GitHub Desktop).
  No token is stored here.
#>

$ErrorActionPreference = 'Continue'   # git writes progress to stderr; check $LASTEXITCODE instead

$Repo          = 'C:\Users\jfwea\GitHub\rtb-marketing-projects'
$SubDirs       = @('daily-news-brief', 'weekly-news-brief')
$LogFile       = 'C:\Users\jfwea\OneDrive\Desktop\CLAUDE\RTB PROJECTS\News\_state\push-log.txt'
$SettleMinutes = 3

function Write-Log ($msg) {
    $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Write-Host $line
    try { Add-Content -Path $LogFile -Value $line -ErrorAction Stop }
    catch { Add-Content -Path (Join-Path $env:TEMP 'rtb-push-log.txt') -Value $line }
}

# True if the working-tree file at $Path matches $Rev:$Path, ignoring CR/LF differences.
function Test-SameAsRev ($Rev, $Path) {
    $null = & git cat-file -e "${Rev}:$Path" 2>&1
    if ($LASTEXITCODE -ne 0) { return $false }
    $tmp = [IO.Path]::GetTempFileName()
    try {
        cmd /c "git show `"${Rev}:$Path`" > `"$tmp`"" | Out-Null   # cmd keeps the bytes intact
        $null = & git diff --no-index --quiet --ignore-cr-at-eol -- $tmp (Join-Path $Repo $Path) 2>&1
        return ($LASTEXITCODE -eq 0)
    } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}

try {
    Write-Log "=== push-daily-brief v3 start ==="

    if (-not (Test-Path $Repo)) { Write-Log "FAIL: repo not found at $Repo"; exit 1 }
    if ($Repo -like '*OneDrive*') { Write-Log "FAIL: repo path is under OneDrive. Aborting."; exit 1 }
    Set-Location $Repo

    $null = & git --version 2>&1
    if ($LASTEXITCODE -ne 0) { Write-Log "FAIL: git not on PATH."; exit 1 }

    # Stale lock cleanup
    foreach ($lock in @('.git\index.lock', '.git\objects\maintenance.lock', '.git\HEAD.lock')) {
        $p = Join-Path $Repo $lock
        if ((Test-Path $p) -and ((Get-Item $p).LastWriteTime -lt (Get-Date).AddMinutes(-10))) {
            Remove-Item $p -Force -ErrorAction SilentlyContinue
            Write-Log "Removed stale lock: $lock"
        }
    }

    # Settle guard
    $cutoff = (Get-Date).AddMinutes(-$SettleMinutes)
    $fresh = foreach ($dir in $SubDirs) {
        $d = Join-Path $Repo $dir
        if (Test-Path $d) { Get-ChildItem $d -Recurse -File | Where-Object { $_.LastWriteTime -gt $cutoff } }
    }
    if ($fresh) {
        Write-Log "Files still being written ($(@($fresh).Count) changed in last $SettleMinutes min). Will retry next run."
        Write-Log "=== end (waiting) ==="
        exit 0
    }

    & git fetch origin 2>&1 | ForEach-Object { Write-Log "fetch: $_" }

    # Already-published cleanup (v3): clear local copies identical to origin/main
    $local = @(& git -c core.quotepath=false ls-files --others --modified --exclude-standard -- $SubDirs) |
             Where-Object { $_ } | Sort-Object -Unique
    foreach ($p in $local) {
        if (Test-SameAsRev 'origin/main' $p) {
            $tracked = & git ls-files -- $p
            if ($tracked) { & git checkout -q -- $p 2>&1 | Out-Null }
            else          { Remove-Item -LiteralPath (Join-Path $Repo $p) -Force }
            Write-Log "Already on GitHub, cleared local copy: $p"
        }
    }

    & git pull --rebase --autostash origin main 2>&1 | ForEach-Object { Write-Log "pull: $_" }
    if ($LASTEXITCODE -ne 0) {
        Write-Log "FAIL: pull --rebase failed, likely a conflict."
        Write-Log "      Recover with: git rebase --abort; git stash list  (then inspect before resetting)"
        exit 1
    }

    foreach ($dir in $SubDirs) {
        if (Test-Path (Join-Path $Repo $dir)) {
            & git add -- $dir 2>&1 | ForEach-Object { Write-Log "add: $_" }
        }
    }

    # Duplicate guard
    $staged = & git diff --cached --name-only
    if ([string]::IsNullOrWhiteSpace($staged)) {
        Write-Log "No staged changes. Nothing to push."
        Write-Log "=== end (no-op) ==="
        exit 0
    }
    $stagedList = $staged -split "`n" | Where-Object { $_ }

    $dailyCard  = $stagedList | Where-Object { $_ -match 'daily-news-brief/_teams_card\.json' }
    $weeklyCard = $stagedList | Where-Object { $_ -match 'weekly-news-brief/_teams_card\.json' }

    # Consistency guard: card date must match index.html title date
    if ($dailyCard) {
        $card  = Get-Content (Join-Path $Repo 'daily-news-brief\_teams_card.json') -Raw -Encoding UTF8
        $index = Get-Content (Join-Path $Repo 'daily-news-brief\index.html') -Raw -Encoding UTF8
        $m = [regex]::Match($card, 'DAILY INTEL\s*\S\s*([A-Za-z]+, [A-Za-z]+ \d{1,2}, \d{4})')
        if ($m.Success -and ($index -notmatch [regex]::Escape($m.Groups[1].Value))) {
            & git reset -q 2>&1 | Out-Null
            Write-Log "Card is dated '$($m.Groups[1].Value)' but index.html is not. Waiting for the brief to finish."
            Write-Log "=== end (waiting) ==="
            exit 0
        }
    }

    Write-Log "Staged files:"
    $stagedList | ForEach-Object { Write-Log "  $_" }
    if ($dailyCard)  { Write-Log "Daily card changed  -> this push WILL post the daily card to Teams." }
    if ($weeklyCard) { Write-Log "Weekly card changed -> this push WILL post the weekly card to Teams." }
    if (-not $dailyCard -and -not $weeklyCard) { Write-Log "No card payload changed -> no Teams post." }

    $stamp = Get-Date -Format 'yyyy-MM-dd'
    $msg   = if ($weeklyCard -and $dailyCard) { "Daily brief $stamp + Teams card, plus weekly brief" }
             elseif ($weeklyCard)             { "Weekly brief $stamp (auto-push)" }
             elseif ($dailyCard)              { "Daily brief $stamp + Teams card" }
             else                             { "Brief files update $stamp (auto-push, no card)" }

    & git commit -m $msg 2>&1 | ForEach-Object { Write-Log "commit: $_" }
    if ($LASTEXITCODE -ne 0) { Write-Log "FAIL: commit failed."; exit 1 }

    & git push origin main 2>&1 | ForEach-Object { Write-Log "push: $_" }
    if ($LASTEXITCODE -ne 0) {
        Write-Log "FAIL: push failed. If auth, open GitHub Desktop and sync once to refresh the credential."
        exit 1
    }

    Write-Log "SUCCESS: pushed. Teams Actions fire from GitHub within about a minute."
    Write-Log "=== end ==="
    exit 0
}
catch {
    Write-Log "UNHANDLED ERROR: $($_.Exception.Message)"
    exit 1
}
