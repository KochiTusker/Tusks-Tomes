# Tusk's Tomes (Docker) - install what is missing, then start Tomes. Windows.
#
# Start it with Install-Tomes.bat (double-click). Order, always:
#   1. every check, 2. one report, 3. only then - and only after you type
#   yes to a prompt that says what is installed, from where, and where the
#   terms are - the install, 4. check again, 5. start Tomes.
# Docker is downloaded from Docker's own servers at this moment; it is never
# part of this folder. Windows asks for administrator approval itself (UAC).
#
#   -PreflightOnly   print the report and stop; changes nothing
param([switch]$PreflightOnly, [string]$LauncherPath)

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here 'Tomes-Checks.ps1')
$Req = Read-Requirements (Join-Path $here 'requirements.conf')
if (-not $LauncherPath) { $LauncherPath = Join-Path (Split-Path -Parent $here) 'Start-Tomes.bat' }

# Everything that changes the PC goes through these three functions, so the
# tests can see exactly what would run (and that nothing runs without yes).
function Invoke-Elevated {
    param([string]$File, [string[]]$Arguments)
    $p = Start-Process -FilePath $File -ArgumentList $Arguments -Verb RunAs -Wait -PassThru
    return $p.ExitCode
}
function Invoke-Console {
    param([string]$File, [string[]]$Arguments)
    & $File @Arguments
    return $LASTEXITCODE
}
function Save-Download {
    param([string]$Url, [string]$To)
    (New-Object System.Net.WebClient).DownloadFile($Url, $To)
}

# The only way anything is installed: the word yes, typed by the person.
function Confirm-Yes {
    param([scriptblock]$Read = { Read-Host ' Type yes to go ahead (anything else cancels)' })
    $a = & $Read
    return ($null -ne $a -and $a.Trim().ToLower() -eq 'yes')
}

function Write-Plan {
    param([string[]]$Plan, $Req, $Facts)
    Write-Host ''
    Write-Host ' WHAT WILL BE INSTALLED' -ForegroundColor Cyan
    if ($Plan -contains 'wsl-install' -or $Plan -contains 'wsl-update') {
        Write-Host '  - Windows Subsystem for Linux 2 (WSL), from Microsoft, using Windows'' own'
        Write-Host '    "wsl --install --no-distribution" (or "wsl --update"). It is open source (MIT):'
        Write-Host '    https://github.com/microsoft/WSL/blob/master/LICENSE'
        Write-Host '    Windows may need a restart afterwards; run this installer again then.'
    }
    if ($Plan -contains 'docker') {
        Write-Host '  - Docker Desktop, about 600 MB, downloaded now from Docker''s own servers:'
        if ($Facts.Winget) { Write-Host "    winget install -e --id $($Req.WINGET_ID)  (winget fetches it from desktop.docker.com)" }
        else { Write-Host "    $(Get-InstallerUrl $Facts $Req)" }
        Write-Host '    Docker Desktop is free for personal use, education, non-commercial open'
        Write-Host '    source and small businesses; larger companies need a paid plan. Its terms,'
        Write-Host '    the Docker Subscription Service Agreement, are here:'
        Write-Host "    $($Req.URL_TERMS)"
        Write-Host '    Typing yes means you have read and accept them: the installer is then told'
        Write-Host '    so (its accept-licence option), which skips Docker''s own terms screen.'
    }
    Write-Host '  Windows will ask you to approve the changes (a dialog; the PC''s own prompt).'
    Write-Host ''
}

function Get-InstallerUrl {
    param($Facts, $Req)
    if ($Facts.Arch -eq 'ARM64') { return $Req.URL_WINDOWS_INSTALLER_ARM64 }
    return $Req.URL_WINDOWS_INSTALLER
}

# Runs the plan. Called only after Confirm-Yes returned true.
function Invoke-InstallPlan {
    param([string[]]$Plan, $Req, $Facts)
    foreach ($step in $Plan) {
        switch ($step) {
            'wsl-install' {
                Write-Host ' Installing WSL (approve the Windows prompt)...'
                $code = Invoke-Elevated 'wsl.exe' @('--install', '--no-distribution')
                if ($code -ne 0) { Write-Host " [note] wsl --install ended with code $code." -ForegroundColor Yellow }
            }
            'wsl-update' {
                Write-Host ' Updating WSL (approve the Windows prompt)...'
                $code = Invoke-Elevated 'wsl.exe' @('--update')
                if ($code -ne 0) { Write-Host " [note] wsl --update ended with code $code." -ForegroundColor Yellow }
            }
            'docker' {
                if ($Facts.Winget) {
                    Write-Host ' Installing Docker Desktop with winget (approve the Windows prompt)...'
                    $code = Invoke-Console 'winget' @('install', '-e', '--id', $Req.WINGET_ID, '--silent',
                        '--accept-package-agreements', '--accept-source-agreements')
                } else {
                    $url = Get-InstallerUrl $Facts $Req
                    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('tomes-docker-' + [guid]::NewGuid().ToString('N'))
                    New-Item -ItemType Directory -Path $tmp | Out-Null
                    $exe = Join-Path $tmp 'Docker Desktop Installer.exe'
                    Write-Host " Downloading Docker Desktop from $url (a few minutes)..."
                    Save-Download $url $exe
                    $sig = Get-AuthenticodeSignature -LiteralPath $exe
                    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'Docker Inc') {
                        Remove-Item -LiteralPath $tmp -Recurse -Force
                        throw 'The download is not signed by Docker Inc, so it was not run.'
                    }
                    Write-Host ' Installing Docker Desktop (approve the Windows prompt; a few minutes)...'
                    $code = Invoke-Elevated $exe @('install', '--quiet', '--accept-license')
                    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
                }
                if ($code -ne 0) { throw "Docker Desktop's installer ended with code $code. Nothing else was changed." }
            }
        }
    }
}

function Start-DockerDesktop {
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $exe) { Start-Process -FilePath $exe }
}

function Invoke-Main {
    Write-Host ''
    Write-Host " Tusk's Tomes (Docker): install" -ForegroundColor Cyan
    Write-Host ' Checking this PC first. Nothing is changed until you say so.'

    $facts = Get-SystemFacts -Req $Req -LauncherDir (Split-Path -Parent $here)
    $checks = Get-PreflightReport -Facts $facts -Req $Req
    Write-Report $checks
    if ($PreflightOnly) { return 0 }

    $blockers = Get-Blockers $checks
    $plan = Get-InstallPlan $checks
    if ($blockers.Count -gt 0 -and $plan.Count -gt 0) {
        Write-Host ''
        Write-Host ' Nothing was installed. Fix the PROBLEM lines above (each has its fix), then run this again.' -ForegroundColor Red
        return 2
    }

    if ($plan.Count -gt 0) {
        Write-Plan $plan $Req $facts
        if (-not (Confirm-Yes)) { Write-Host ' Cancelled. Nothing was installed.'; return 1 }
        Invoke-InstallPlan $plan $Req $facts
        if ($plan -contains 'docker') {
            Write-Host ' Starting Docker Desktop. If it shows a window, let it finish; this can take a minute or two.'
            Start-DockerDesktop
            $waited = 0
            $dock = $null
            while ($waited -lt 300) {
                $dock = Find-DockerCli
                if ($dock -and (Invoke-Capture -File $dock -Arguments @('info')).Code -eq 0) { break }
                Start-Sleep -Seconds 5; $waited += 5
            }
        }
        Write-Host ''
        Write-Host ' Checking again...'
        $facts = Get-SystemFacts -Req $Req -LauncherDir (Split-Path -Parent $here)
        $checks = Get-PreflightReport -Facts $facts -Req $Req
        Write-Report $checks
    } else {
        Write-Host ''
        Write-Host ' Everything Tomes needs is already installed.'
    }

    $n = Get-Summary $checks
    if ($n.problem -gt 0 -or $n.missing -gt 0) {
        Write-Host ''
        if (@($checks | Where-Object { $_.Id -eq 'wsl' -and $_.Status -ne 'ok' }).Count -gt 0) {
            Write-Host ' Windows probably needs a RESTART to finish setting up WSL. Restart, then double-click' -ForegroundColor Yellow
            Write-Host ' Install-Tomes.bat again: it only installs what is still missing.' -ForegroundColor Yellow
        }
        Write-Host ' Not everything is ready yet; the lines above say what is left. Tomes was not started.'
        return 2
    }

    Write-Host ''
    Write-Host " All checks passed. Starting Tusk's Tomes..." -ForegroundColor Green
    if (-not (Test-Path -LiteralPath $LauncherPath)) { throw "Start-Tomes.bat was not found at $LauncherPath" }
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', ('"' + $LauncherPath + '"') -Wait -NoNewWindow
    return 0
}

# Loaded with ". Install-Tomes.ps1" by the tests: define, do not run.
if ($MyInvocation.InvocationName -ne '.') { exit @(Invoke-Main)[-1] }
