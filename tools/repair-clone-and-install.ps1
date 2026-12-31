<#
  repair-clone-and-install.ps1  (2026-10-15) -- run ONCE in a normal PowerShell window:

    powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\jfwea\GitHub\rtb-marketing-projects\tools\repair-clone-and-install.ps1"

  What it fixes
  1. Clone drift. The local branch was 1 commit ahead and many behind GitHub.
     Everything the briefs staged since 9/30 is already on GitHub (published by
     the Chrome upload task), so the clone is reset to match GitHub exactly.
     The ONLY local-only work is the tools\ folder (these push scripts); it is
     backed up first and re-committed afterwards.
  2. The scheduled push task. install-push-task.ps1 was written on 9/23 but
     never run, so no push has been logged since 9/21. It is run at the end.

  Safety
  - Makes a backup branch (backup/pre-sync-2026-10-15) of the old local commit.
  - Copies tools\ to %TEMP% before touching anything.
  - Before resetting, checks every locally changed or untracked file. If any of
    them has content that is NOT already on GitHub (or in the last local
    commit), it stops and lists them instead of discarding anything.

  Sign-in: the final step pushes the tools\ commit (this does not post to Teams).
  If Git Credential Manager asks you to sign in, sign in to GitHub in the
  browser window it opens, or paste your new fine-grained token as the password.
#>

$ErrorActionPreference = 'Continue'
$Repo     = 'C:\Users\jfwea\GitHub\rtb-marketing-projects'
$Backup   = 'backup/pre-sync-2026-10-15'
$ToolsBak = Join-Path $env:TEMP ("rtb-tools-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$Rescue   = "$ToolsBak-archives"   # dated archive pages that never reached GitHub

function Step ($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
function Fail ($m) { Write-Host "STOPPED: $m" -ForegroundColor Red; exit 1 }
function Git-Ok { & git @args; if ($LASTEXITCODE -ne 0) { Fail "git $($args -join ' ') failed (exit $LASTEXITCODE)" } }

function Test-SameAsRev ($Rev, $Path) {
    $null = & git cat-file -e "${Rev}:$Path" 2>&1
    if ($LASTEXITCODE -ne 0) { return $false }
    $tmp = [IO.Path]::GetTempFileName()
    try {
        cmd /c "git show `"${Rev}:$Path`" > `"$tmp`"" | Out-Null
        $null = & git diff --no-index --quiet --ignore-cr-at-eol -- $tmp (Join-Path $Repo $Path) 2>&1
        return ($LASTEXITCODE -eq 0)
    } finally { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}

if ($Repo -like '*OneDrive*') { Fail "repo path is under OneDrive." }
if (-not (Test-Path (Join-Path $Repo '.git'))) { Fail "no git repo at $Repo" }
Set-Location $Repo

Step "Checking for leftover git locks"
if (Get-Process git -ErrorAction SilentlyContinue) { Fail "a git process is running (close GitHub Desktop and retry)." }
foreach ($lock in @('.git\index.lock', '.git\HEAD.lock', '.git\refs\heads\main.lock', '.git\objects\maintenance.lock')) {
    if (Test-Path $lock) { Remove-Item $lock -Force; Write-Host "removed $lock" }
}

Step "Backing up tools\ to $ToolsBak and the current commit to branch $Backup"
Copy-Item -Path (Join-Path $Repo 'tools') -Destination $ToolsBak -Recurse -Force
& git rev-parse --verify --quiet $Backup | Out-Null
if ($LASTEXITCODE -ne 0) { Git-Ok branch $Backup HEAD } else { Write-Host "backup branch already exists; leaving it" }

Step "Fetching from GitHub"
Git-Ok fetch origin
Write-Host ("local:  " + (& git log -1 --format='%h %ci %s' HEAD))
Write-Host ("github: " + (& git log -1 --format='%h %ci %s' origin/main))

Step "Checking that nothing local would be lost"
$changed = @(& git -c core.quotepath=false ls-files --others --modified --exclude-standard) | Where-Object { $_ } | Sort-Object -Unique
$deleted = @(& git -c core.quotepath=false ls-files --deleted) | Where-Object { $_ }
$unique  = @()
$keep    = @()
foreach ($p in $changed) {
    if ($p -like 'tools/*') { continue }
    if (-not (Test-Path -LiteralPath (Join-Path $Repo $p))) { continue }
    if ((Test-SameAsRev 'origin/main' $p) -or (Test-SameAsRev 'HEAD' $p)) { continue }
    $unique += $p
}
# Files committed only in the local commit (not on GitHub), other than tools\
$localOnly = @(& git -c core.quotepath=false diff --name-only origin/main...HEAD) | Where-Object { $_ -and $_ -notlike 'tools/*' }
foreach ($p in $localOnly) {
    $null = & git cat-file -e "origin/main:$p" 2>&1
    if ($LASTEXITCODE -ne 0) {
        # 2026-12-31: dated archive pages missing from GitHub are kept and published, not treated as a blocker
        $full = Join-Path $Repo $p
        if (($p -match '^daily-news-brief/archive/RTB_2A_Brief_\d{4}-\d{2}-\d{2}\.html$') -and (Test-Path -LiteralPath $full)) { $keep += $p }
        else { $unique += "$p (only in local commit)" }
    }
}
Write-Host ("{0} changed/untracked files checked, {1} local deletions (restored by the reset)." -f $changed.Count, $deleted.Count)
if ($unique.Count -gt 0) {
    Write-Host "These files have content that is not on GitHub:" -ForegroundColor Yellow
    $unique | ForEach-Object { Write-Host "  $_" }
    Fail "nothing was reset. Copy anything you want to keep out of the repo folder, then re-run."
}
Write-Host "OK: everything outside tools\ is already on GitHub." -ForegroundColor Green

if ($keep.Count -gt 0) {
    New-Item -ItemType Directory -Force -Path $Rescue | Out-Null
    foreach ($p in $keep) {
        Copy-Item -LiteralPath (Join-Path $Repo $p) -Destination $Rescue -Force
        if (-not (Test-Path -LiteralPath (Join-Path $Rescue (Split-Path $p -Leaf)))) { Fail "could not back up $p" }
        Write-Host "will publish missing archive page: $p"
    }
}

Step "Resetting the clone to match GitHub"
Git-Ok reset --hard origin/main
# remove leftover untracked files outside tools\ (all verified identical to GitHub above)
@(& git -c core.quotepath=false ls-files --others --exclude-standard) | Where-Object { $_ -and $_ -notlike 'tools/*' } |
    ForEach-Object { Remove-Item -LiteralPath (Join-Path $Repo $_) -Force; Write-Host "removed duplicate $_" }

Step "Restoring tools\ and committing it"
New-Item -ItemType Directory -Force -Path (Join-Path $Repo 'tools') | Out-Null
Copy-Item -Path (Join-Path $ToolsBak '*') -Destination (Join-Path $Repo 'tools') -Recurse -Force
Git-Ok add tools
foreach ($p in $keep) {
    Copy-Item -LiteralPath (Join-Path $Rescue (Split-Path $p -Leaf)) -Destination (Join-Path $Repo $p) -Force
    Git-Ok add $p
}
$staged = & git diff --cached --name-only
if ($staged) {
    Git-Ok commit -q -m "Add Windows push scripts (tools/, push v3) and missing archive pages"
    Step "Pushing the tools commit (no Teams post; sign in if prompted)"
    Git-Ok push origin main
} else { Write-Host "tools\ already matches GitHub" }

Step "Clone status (should say main...origin/main with nothing after it)"
& git status -sb | Select-Object -First 5

Step "Installing the scheduled push task"
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Repo 'tools\install-push-task.ps1')

Write-Host "`nDone. Backup of tools\: $ToolsBak   Backup branch: $Backup" -ForegroundColor Green
