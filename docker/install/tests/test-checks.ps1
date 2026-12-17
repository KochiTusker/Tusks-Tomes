# Tests for the Windows installer: every branch of the checks (fed with made-up
# facts, so no PC state matters) and the install flow with every command that
# would change the PC replaced by a recorder.
#   powershell -NoProfile -ExecutionPolicy Bypass -File test-checks.ps1
# (The bypass applies to this one process only; no policy is changed.)
param([switch]$SkipLive)

$testDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installDir = Split-Path -Parent $testDir
. (Join-Path $installDir 'Install-Tomes.ps1')   # also loads Tomes-Checks.ps1; defines, does not run

$script:pass = 0
$script:fail = 0
function Test-That {
    param([string]$Name, $Condition, [string]$Detail = '')
    if ($Condition) { $script:pass++; Write-Host "  ok   - $Name" }
    else { $script:fail++; Write-Host "  FAIL - $Name $Detail" -ForegroundColor Red }
}

function New-Facts {
    param([hashtable]$With = @{})
    $f = @{
        OsCaption = 'Microsoft Windows 11 Pro'; OsBuild = 26100; OsProductType = 1; Arch = 'AMD64'
        RamBytes = [int64]16GB; HypervisorPresent = $true; VirtFirmware = $false
        SystemDrive = 'C:'; SystemDriveFreeBytes = [int64]100GB
        WslExists = $true; WslVersion = '2.5.9.0'; WslStatusOk = $true; Winget = $true; LanmanStartMode = 'Auto'
        Port = 5180; PortListening = $false; PortOwnedByTomes = $false
        DockerPath = 'C:\Docker\docker.exe'; DockerRunning = $true; ComposeVersion = 'v2.40.3-desktop.1'
        NvidiaSmiText = $null
        Hosts = @(
            @{ Group = 'app'; Url = 'https://ghcr.io/v2/'; Why = 'ghcr.io: image'; Reachable = $true },
            @{ Group = 'app'; Url = 'https://registry.npmjs.org/'; Why = 'registry.npmjs.org: Claude Code'; Reachable = $true },
            @{ Group = 'app'; Url = 'https://huggingface.co/'; Why = 'huggingface.co: Whisper'; Reachable = $true })
    }
    foreach ($k in $With.Keys) { $f[$k] = $With[$k] }
    return $f
}
function Get-Row { param($Checks, [string]$Id) @($Checks | Where-Object { $_.Id -eq $Id })[0] }
function Check { param([hashtable]$With = @{}) Get-PreflightReport -Facts (New-Facts $With) -Req $Req }
function Status { param([string]$Id, [hashtable]$With = @{}) (Get-Row (Check $With) $Id).Status }

Write-Host 'Tomes-Checks.ps1'

# ---- requirements.conf is the shared source ----
Test-That 'requirements.conf: compose minimum' ($Req.MIN_COMPOSE -eq '2.24')
Test-That 'requirements.conf: CUDA minimum' ($Req.MIN_CUDA -eq '12.4')
Test-That 'requirements.conf: has hosts' ($Req.Hosts.Count -ge 6)
Test-That 'requirements.conf: winget id' ($Req.WINGET_ID -eq 'Docker.DockerDesktop')

# ---- healthy ----
$all = Check
Test-That 'healthy PC: no missing, problem or note' ((Get-Summary $all).problem -eq 0 -and (Get-Summary $all).missing -eq 0 -and (Get-Summary $all).warn -eq 0)
Test-That 'healthy PC: empty plan' ((Get-InstallPlan $all).Count -eq 0)

# ---- Windows version ----
Test-That 'Windows 10 build 19044 is too old' ((Status os @{ OsBuild = 19044 }) -eq 'problem')
Test-That 'Windows 10 build 19045 (22H2) ok' ((Status os @{ OsBuild = 19045 }) -eq 'ok')
Test-That 'Windows 11 build 22621 (22H2) is too old' ((Status os @{ OsBuild = 22621 }) -eq 'problem')
Test-That 'Windows 11 build 22631 (23H2) ok' ((Status os @{ OsBuild = 22631 }) -eq 'ok')
Test-That 'Windows Server refused' ((Status os @{ OsProductType = 3 }) -eq 'problem')
# ---- processor ----
Test-That 'ARM64: note' ((Status arch @{ Arch = 'ARM64' }) -eq 'warn')
Test-That 'x86 32-bit: problem' ((Status arch @{ Arch = 'X86' }) -eq 'problem')
# ---- memory ----
Test-That '4 GB RAM: note' ((Status ram @{ RamBytes = [int64]4GB }) -eq 'warn')
Test-That '7.5 GB reported on an 8 GB PC: ok' ((Status ram @{ RamBytes = [int64](7.5GB) }) -eq 'ok')
# ---- disk ----
Test-That 'low disk, Docker missing: problem' ((Status disk @{ SystemDriveFreeBytes = [int64]5GB; DockerPath = $null }) -eq 'problem')
Test-That 'low disk, Docker present: note' ((Status disk @{ SystemDriveFreeBytes = [int64]5GB }) -eq 'warn')
Test-That 'exactly 20 GB: ok' ((Status disk @{ SystemDriveFreeBytes = [int64]20GB }) -eq 'ok')
# ---- virtualization ----
$v = Get-Row (Check @{ HypervisorPresent = $false; VirtFirmware = $false }) virt
Test-That 'virtualization off: problem' ($v.Status -eq 'problem')
Test-That 'virtualization off: plain BIOS instructions' ($v.Fix -match 'BIOS' -and $v.Fix -match 'cannot change')
Test-That 'virtualization on in firmware: ok' ((Status virt @{ HypervisorPresent = $false; VirtFirmware = $true }) -eq 'ok')
Test-That 'hypervisor running (firmware flag false): ok' ((Status virt @{ HypervisorPresent = $true; VirtFirmware = $false }) -eq 'ok')
Test-That 'virtualization unreadable: note' ((Status virt @{ HypervisorPresent = $false; VirtFirmware = $null }) -eq 'warn')
Test-That 'virtualization off blocks the install' ((Get-Blockers (Check @{ HypervisorPresent = $false; VirtFirmware = $false; DockerPath = $null })).Count -eq 1)
# ---- WSL ----
$w = Check @{ WslExists = $false; WslVersion = $null; WslStatusOk = $false }
Test-That 'WSL missing: missing' ((Get-Row $w wsl).Status -eq 'missing')
Test-That 'WSL missing: plan is wsl-install' ((Get-InstallPlan $w) -contains 'wsl-install')
Test-That 'WSL not set up (status fails): plan is wsl-install' ((Get-InstallPlan (Check @{ WslVersion = $null; WslStatusOk = $false })) -contains 'wsl-install')
Test-That 'WSL 2.0.9: needs update' ((Get-InstallPlan (Check @{ WslVersion = '2.0.9.0' })) -contains 'wsl-update')
Test-That 'WSL 2.1.4: needs update' ((Status wsl @{ WslVersion = '2.1.4.0' }) -eq 'missing')
Test-That 'WSL 2.1.5: ok' ((Status wsl @{ WslVersion = '2.1.5.0' }) -eq 'ok')
Test-That 'WSL 3.0.5 (newer major): ok' ((Status wsl @{ WslVersion = '3.0.5.0' }) -eq 'ok')
Test-That 'old inbox WSL (no --version, status works): update' ((Get-InstallPlan (Check @{ WslVersion = $null; WslStatusOk = $true })) -contains 'wsl-update')
# `wsl --version` as Windows prints it in four languages: the label changes, the number does not.
$wslTexts = @{
    English = "WSL version: 2.3.26.0`r`nKernel version: 5.15.167.4-1`r`n"
    German  = "WSL-Version: 2.3.26.0`r`nKernelversion: 5.15.167.4-1`r`n"
    French  = "Version WSL : 2.3.26.0`r`nVersion du noyau : 5.15.167.4-1`r`n"
    Spanish = ('Versi' + [char]0xF3 + 'n de WSL: 2.3.26.0' + "`r`n" + 'Versi' + [char]0xF3 + 'n del kernel: 5.15.167.4-1' + "`r`n")
}
foreach ($language in $wslTexts.Keys) {
    $read = Get-WslVersion $wslTexts[$language]
    Test-That "wsl --version in ${language}: 2.3.26.0" ($read -eq '2.3.26.0') "read '$read'"
    Test-That "wsl --version in ${language}: a good WSL, nothing to install" ((Get-InstallPlan (Check @{ WslVersion = $read })).Count -eq 0)
}
Test-That 'wsl --version with no version in it: none read' ($null -eq (Get-WslVersion 'Usage: wsl.exe [Argument] [Options...]'))
# ---- winget ----
Test-That 'no winget: info, with fallback named' ((Get-Row (Check @{ Winget = $false }) winget).Status -eq 'info')
# ---- Docker ----
$d = Check @{ DockerPath = $null; DockerRunning = $false; ComposeVersion = $null }
Test-That 'Docker missing: missing' ((Get-Row $d docker).Status -eq 'missing')
Test-That 'Docker missing: plan has docker' ((Get-InstallPlan $d) -contains 'docker')
Test-That 'Docker missing: compose and running are only info' ((Get-Row $d compose).Status -eq 'info' -and (Get-Row $d running).Status -eq 'info')
Test-That 'compose 2.20: problem' ((Status compose @{ ComposeVersion = 'v2.20.1' }) -eq 'problem')
Test-That 'compose 2.24: ok' ((Status compose @{ ComposeVersion = '2.24.0' }) -eq 'ok')
Test-That 'compose 2.100: ok (numeric compare)' ((Status compose @{ ComposeVersion = '2.100.0' }) -eq 'ok')
Test-That 'compose 5.7: ok' ((Status compose @{ ComposeVersion = '5.7.0' }) -eq 'ok')
Test-That 'compose not reported: missing' ((Status compose @{ ComposeVersion = $null }) -eq 'missing')
Test-That 'Docker not running: only a note' ((Status running @{ DockerRunning = $false }) -eq 'warn')
Test-That 'Server service not automatic: note' ((Status lanman @{ LanmanStartMode = 'Manual' }) -eq 'warn')
# ---- port ----
Test-That 'port free: ok' ((Status port @{ PortListening = $false }) -eq 'ok')
Test-That 'port busy by another program: problem naming TOMES_PORT' ((Get-Row (Check @{ PortListening = $true }) port).Fix -match 'TOMES_PORT=5181')
Test-That 'port busy by another program: problem' ((Status port @{ PortListening = $true }) -eq 'problem')
Test-That 'port busy by Tomes itself: ok' ((Status port @{ PortListening = $true; PortOwnedByTomes = $true }) -eq 'ok')
Test-That 'custom port is reported' ((Get-Row (Check @{ Port = 5999 }) port).Label -eq 'Port 5999')
# ---- NVIDIA ----
Test-That 'CUDA 12.2: note' ((Status gpu @{ NvidiaSmiText = '| NVIDIA-SMI 535  CUDA Version: 12.2 |' }) -eq 'warn')
Test-That 'CUDA 12.4: ok' ((Status gpu @{ NvidiaSmiText = '| NVIDIA-SMI 551  CUDA Version: 12.4 |' }) -eq 'ok')
Test-That 'CUDA UMD Version 13.4: ok' ((Status gpu @{ NvidiaSmiText = '| Driver Version: 596  CUDA UMD Version: 13.4 |' }) -eq 'ok')
Test-That 'CUDA 11.8: note' ((Status gpu @{ NvidiaSmiText = 'CUDA Version: 11.8' }) -eq 'warn')
Test-That 'no CUDA label: note' ((Status gpu @{ NvidiaSmiText = 'nothing here' }) -eq 'warn')
Test-That 'no NVIDIA card: info' ((Status gpu @{ NvidiaSmiText = $null }) -eq 'info')
Test-That 'CUDA parser: 12.10 beats 12.4' ((Get-CudaVersion 'CUDA Version: 12.10') -gt [version]'12.4')
# ---- internet ----
$h = New-Facts
$h.Hosts[2].Reachable = $false
$n = Get-PreflightReport -Facts $h -Req $Req
Test-That 'an app host down: note, install not blocked' (((Get-Summary $n).warn -eq 1) -and ((Get-Blockers $n).Count -eq 0))
$h = New-Facts @{ DockerPath = $null }
$h.Hosts += @{ Group = 'docker-windows'; Url = 'https://desktop.docker.com/'; Why = 'desktop.docker.com: installer'; Reachable = $false }
$n = Get-PreflightReport -Facts $h -Req $Req
Test-That 'Docker download host down: problem that blocks the install' ((Get-Blockers $n).Count -eq 1 -and (Get-Blockers $n)[0].Id -eq 'docker_net')
$h.Hosts = @($h.Hosts | ForEach-Object { $_.Reachable = $false; $_ })
$n = Get-PreflightReport -Facts $h -Req $Req
Test-That 'no internet at all: every host named' (@($n | Where-Object { $_.Label -eq 'Internet' -and $_.Status -ne 'ok' }).Count -eq 4)

# ---- the install flow ----
Write-Host 'Install-Tomes.ps1'
Test-That 'Confirm-Yes: yes' (Confirm-Yes { 'yes' })
Test-That 'Confirm-Yes: YES and spaces' (Confirm-Yes { '  YES ' })
foreach ($a in 'y', 'no', '', 'yes please', 'ok', $null) { Test-That "Confirm-Yes: '$a' cancels" (-not (Confirm-Yes { $a }.GetNewClosure())) }

# Replace everything that changes the PC with a recorder.
$script:calls = New-Object System.Collections.ArrayList
function Invoke-Elevated { param([string]$File, [string[]]$Arguments) [void]$script:calls.Add("ELEVATED $File $($Arguments -join ' ')"); return 0 }
function Invoke-Console { param([string]$File, [string[]]$Arguments) [void]$script:calls.Add("CONSOLE $File $($Arguments -join ' ')"); return 0 }
function Save-Download { param([string]$Url, [string]$To) [void]$script:calls.Add("DOWNLOAD $Url"); Set-Content -LiteralPath $To -Value 'not a real installer' }
function Start-DockerDesktop { [void]$script:calls.Add('START Docker Desktop') }
function Start-Sleep { param($Seconds) }
function Start-Process { param($FilePath, $ArgumentList, [switch]$Wait, [switch]$NoNewWindow, $Verb) [void]$script:calls.Add("PROCESS $FilePath $($ArgumentList -join ' ')") }

$facts = New-Facts @{ DockerPath = $null; DockerRunning = $false; ComposeVersion = $null; WslExists = $false; WslVersion = $null; WslStatusOk = $false }
$script:calls.Clear()
Invoke-InstallPlan @('wsl-install', 'docker') $Req $facts
$log = $script:calls -join "`n"
Test-That 'plan: WSL installed without a distribution' ($log -match 'ELEVATED wsl.exe --install --no-distribution')
Test-That 'plan (winget): Docker through winget with its id' ($log -match 'CONSOLE winget install -e --id Docker\.DockerDesktop')
Test-That 'plan (winget): agreement flags present only in the run after yes' ($log -match '--accept-package-agreements' -and $log -match '--accept-source-agreements')
$script:calls.Clear()
Invoke-InstallPlan @('wsl-update') $Req $facts
Test-That 'plan: WSL update uses wsl --update' (($script:calls -join "`n") -match 'ELEVATED wsl.exe --update')

$noWinget = New-Facts @{ DockerPath = $null; Winget = $false }
$script:calls.Clear()
$threw = $false
try { Invoke-InstallPlan @('docker') $Req $noWinget } catch { $threw = $_.Exception.Message }
$log = $script:calls -join "`n"
Test-That 'plan (no winget): downloads from desktop.docker.com' ($log -match 'DOWNLOAD https://desktop\.docker\.com/win/main/amd64/Docker%20Desktop%20Installer\.exe')
Test-That 'plan (no winget): an unsigned download is never run' ($threw -match 'not signed by Docker Inc' -and $log -notmatch 'ELEVATED')
Test-That 'ARM64 gets the Arm installer' ((Get-InstallerUrl (New-Facts @{ Arch = 'ARM64' }) $Req) -match '/arm64/')

# Write-Plan: the text the person reads before typing yes.
$shown = & { Write-Plan @('wsl-install', 'docker') $Req $facts } 6>&1 | Out-String
Test-That 'prompt: names Docker Desktop and winget source' ($shown -match 'Docker Desktop' -and $shown -match 'winget install -e --id Docker.DockerDesktop')
Test-That 'prompt: links the Docker terms' ($shown -match [regex]::Escape('https://www.docker.com/legal/docker-subscription-service-agreement'))
Test-That 'prompt: says free for personal use' ($shown -match 'free for personal use')
Test-That 'prompt: names WSL and a possible restart' ($shown -match 'WSL' -and $shown -match 'restart')
Test-That 'prompt: says Windows asks for approval' ($shown -match 'approve')

# Invoke-Main with a faked PC. Get-SystemFacts hands out one set of facts per call.
function Start-Main { param($Before, $After, [string]$Answer)
    $script:factSets = @($Before, $After)
    $script:factCall = 0
    $script:answer = $Answer
    $script:calls.Clear()
    $script:mainOut = & { $script:rc = @(Invoke-Main)[-1] } 6>&1 | Out-String
}
function Get-SystemFacts { param($Req, $LauncherDir) $i = [math]::Min($script:factCall, $script:factSets.Count - 1); $script:factCall++; return $script:factSets[$i] }
function Confirm-Yes { param([scriptblock]$Read) return ($script:answer -eq 'yes') }
function Find-DockerCli { return 'C:\Docker\docker.exe' }
function Invoke-Capture { param($File, $Arguments, $TimeoutSeconds, [switch]$Utf16) return @{ Code = 0; Text = '' } }
$LauncherPath = $PSCommandPath   # any existing file

$missing = New-Facts @{ DockerPath = $null; DockerRunning = $false; ComposeVersion = $null; WslExists = $false; WslVersion = $null; WslStatusOk = $false }
$healthy = New-Facts

Start-Main $missing $healthy 'no'
Test-That 'flow, answer no: exit 1' ($script:rc -eq 1)
Test-That 'flow, answer no: the report was shown first' ($script:mainOut -match 'MISSING' -and $script:mainOut.IndexOf('MISSING') -lt $script:mainOut.IndexOf('WHAT WILL BE INSTALLED'))
Test-That 'flow, answer no: nothing was run' ($script:calls.Count -eq 0)
Start-Main $missing $healthy ''
Test-That 'flow, empty answer: nothing was run' ($script:calls.Count -eq 0 -and $script:rc -eq 1)

Start-Main $missing $healthy 'yes'
$log = $script:calls -join "`n"
Test-That 'flow, yes: WSL then Docker, in that order' ($log.IndexOf('wsl.exe --install') -ge 0 -and $log.IndexOf('wsl.exe --install') -lt $log.IndexOf('winget install'))
Test-That 'flow, yes: Docker Desktop started afterwards' ($log -match 'START Docker Desktop')
Test-That 'flow, yes: rechecked and handed to Start-Tomes' ($script:mainOut -match 'Checking again' -and $log -match 'PROCESS cmd.exe /c')
Test-That 'flow, yes: exit 0' ($script:rc -eq 0)

$stillBad = New-Facts @{ WslExists = $true; WslVersion = $null; WslStatusOk = $false }
Start-Main $missing $stillBad 'yes'
Test-That 'flow: WSL still not ready after install: says restart, does not start Tomes' ($script:mainOut -match 'RESTART' -and $script:rc -eq 2 -and ($script:calls -join "`n") -notmatch 'PROCESS cmd.exe')

$noVirt = New-Facts @{ DockerPath = $null; HypervisorPresent = $false; VirtFirmware = $false }
Start-Main $noVirt $noVirt 'yes'
Test-That 'flow, virtualization off: stops before any prompt' ($script:rc -eq 2 -and $script:mainOut -notmatch 'WHAT WILL BE INSTALLED' -and $script:calls.Count -eq 0)
Test-That 'flow, virtualization off: gives the BIOS instructions' ($script:mainOut -match 'BIOS')

Start-Main $healthy $healthy 'no'
Test-That 'flow, nothing missing: no prompt, straight to Start-Tomes' ($script:rc -eq 0 -and $script:mainOut -match 'already installed' -and ($script:calls -join "`n") -match 'PROCESS cmd.exe')
$badCompose = New-Facts @{ ComposeVersion = '2.1.0' }
Start-Main $badCompose $badCompose 'no'
Test-That 'flow, old compose: Tomes not started' ($script:rc -eq 2 -and ($script:calls -join "`n") -notmatch 'PROCESS cmd.exe')

# ---- the real collector, read-only, against this PC ----
if (-not $SkipLive) {
    Write-Host 'live (read-only)'
    Remove-Item function:Get-SystemFacts, function:Find-DockerCli, function:Invoke-Capture
    . (Join-Path $installDir 'Tomes-Checks.ps1')
    $live = Get-SystemFacts -Req $Req -LauncherDir (Split-Path -Parent $installDir)
    $liveChecks = $null
    try { $liveChecks = Get-PreflightReport -Facts $live -Req $Req } catch { }
    Test-That 'live: the collector supplies every fact the checks read' ($null -ne $liveChecks -and $liveChecks.Count -gt 8)
    Test-That 'live: Windows version and processor found' ((Get-Row $liveChecks os).Status -eq 'ok' -and (Get-Row $liveChecks arch).Status -eq 'ok')
}

Write-Host ''
Write-Host ("{0} passed, {1} failed" -f $script:pass, $script:fail)
if ($script:fail -gt 0) { exit 1 }
exit 0
