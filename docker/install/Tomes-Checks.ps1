# Tusk's Tomes (Docker) - the Windows checks. A library: Install-Tomes.ps1 and
# the tests load it with ". Tomes-Checks.ps1". Nothing here changes the PC.
#
# Two halves, so every branch can be tested without a real PC:
#   Get-SystemFacts    READS the machine and returns a table of facts.
#   Get-PreflightReport  turns a table of facts into the list of checks.
# The limits come from requirements.conf, shared with macOS and Linux.
# Plain ASCII on purpose: Windows PowerShell 5.1 reads a script without a
# byte-order mark in the PC's own code page.

Set-StrictMode -Version 2.0

function Read-Requirements {
    param([string]$Path)
    $r = @{ Hosts = @() }
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
        $k, $v = $line.Split('=', 2)
        $k = $k.Trim(); $v = $v.Trim()
        if ($k -eq 'HOST') {
            $p = $v.Split('|', 3)
            $r.Hosts += @{ Group = $p[0]; Url = $p[1]; Why = $p[2] }
        } else { $r[$k] = $v }
    }
    return $r
}

# Runs a program, returns @{ Code; Text } and never throws. wsl.exe writes
# UTF-16, which shows up as text with gaps unless it is decoded as such.
function Invoke-Capture {
    param([string]$File, [string[]]$Arguments = @(), [int]$TimeoutSeconds = 30, [switch]$Utf16)
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $File
        $psi.Arguments = ($Arguments | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
        if ($Utf16) {
            $psi.StandardOutputEncoding = [System.Text.Encoding]::Unicode
            $psi.StandardErrorEncoding = [System.Text.Encoding]::Unicode
        }
        $p = [System.Diagnostics.Process]::Start($psi)
        $out = $p.StandardOutput.ReadToEndAsync()
        $err = $p.StandardError.ReadToEndAsync()
        if (-not $p.WaitForExit($TimeoutSeconds * 1000)) {
            try { $p.Kill() } catch { }
            return @{ Code = -1; Text = '' }
        }
        $text = ($out.Result + "`n" + $err.Result) -replace "`0", ''
        return @{ Code = $p.ExitCode; Text = $text }
    } catch {
        return @{ Code = -1; Text = '' }
    }
}

function ConvertTo-VersionOrNull {
    param([string]$Text)
    if ($Text -match '(\d+(\.\d+){1,3})') {
        try { return [version]$Matches[1] } catch { return $null }
    }
    return $null
}

# The WSL version in what `wsl --version` prints. Windows words that line in
# its own language ("WSL version: 2.3.26.0", "WSL-Version: 2.3.26.0",
# "Version WSL : 2.3.26.0"), and it is always the first line, so the label is
# not read: the first number shaped like a version is the one.
function Get-WslVersion {
    param([string]$Text)
    if ($Text -match '(\d+(\.\d+){2,3})') { return $Matches[1] }
    return $null
}

# The port set in the kit's .env, read by the launcher's own reader
# (Read-TomesEnv in tomes.ps1), so the installer and the launcher cannot read
# a line differently. Nothing when it is not set or is not a number.
function Get-TomesPort {
    param([string]$LauncherDir)
    $tomes = Join-Path $LauncherDir 'tomes.ps1'
    if (-not (Test-Path -LiteralPath $tomes)) { return $null }
    . $tomes    # loads its functions only
    $values = (Read-TomesEnv (Join-Path $LauncherDir '.env')).Values
    if ($values.ContainsKey('TOMES_PORT') -and $values['TOMES_PORT'] -match '^\d+$') { return $values['TOMES_PORT'] }
    return $null
}

function Get-CudaVersion {
    param([string]$SmiText)
    if ($SmiText -match 'CUDA[A-Za-z ]*Version:\s*(\d+)\.(\d+)') {
        return [version]("{0}.{1}" -f $Matches[1], $Matches[2])
    }
    return $null
}

function Find-DockerCli {
    $c = Get-Command docker.exe -ErrorAction SilentlyContinue
    if ($c) { return $c.Source }
    $p = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
    if (Test-Path -LiteralPath $p) { return $p }
    return $null
}

function Test-HostReachable {
    param([string]$Url)
    try {
        $null = Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
        return $true
    } catch {
        # Any HTTP answer (401, 403, 405...) means the server was reached.
        $resp = $null
        try { $resp = $_.Exception.Response } catch { }
        return ($null -ne $resp)
    }
}

# Reads the PC. Changes nothing (it does start `docker info`, `wsl --status`
# and `wsl --version`, which only report).
function Get-SystemFacts {
    param($Req, [string]$LauncherDir)
    # A Docker installed a minute ago is on the PATH of new windows only.
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

    $f = @{}
    $os = Get-CimInstance Win32_OperatingSystem
    $cs = Get-CimInstance Win32_ComputerSystem
    $cpu = @(Get-CimInstance Win32_Processor)[0]
    $f.OsCaption = $os.Caption
    $f.OsBuild = [int]$os.BuildNumber
    $f.OsProductType = [int]$os.ProductType
    $f.Arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $f.RamBytes = [int64]$cs.TotalPhysicalMemory
    $f.HypervisorPresent = [bool]$cs.HypervisorPresent
    $f.VirtFirmware = $cpu.VirtualizationFirmwareEnabled

    $drive = [System.IO.DriveInfo]($env:SystemDrive)
    $f.SystemDrive = $env:SystemDrive
    $f.SystemDriveFreeBytes = [int64]$drive.AvailableFreeSpace

    $wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
    $f.WslExists = [bool]$wsl
    $f.WslVersion = $null
    $f.WslStatusOk = $false
    if ($wsl) {
        $v = Invoke-Capture -File $wsl.Source -Arguments @('--version') -Utf16
        if ($v.Code -eq 0) { $f.WslVersion = Get-WslVersion $v.Text }
        $s = Invoke-Capture -File $wsl.Source -Arguments @('--status') -Utf16
        $f.WslStatusOk = ($s.Code -eq 0)
    }
    $f.Winget = [bool](Get-Command winget.exe -ErrorAction SilentlyContinue)
    $lm = Get-CimInstance Win32_Service -Filter "Name='LanmanServer'" -ErrorAction SilentlyContinue
    $f.LanmanStartMode = if ($lm) { $lm.StartMode } else { $null }

    $port = $env:TOMES_PORT
    if (-not $port -and $LauncherDir) { $port = Get-TomesPort $LauncherDir }
    if (-not $port) { $port = $Req.DEFAULT_PORT }
    $f.Port = [int]$port
    $f.PortListening = [bool](Get-NetTCPConnection -State Listen -LocalPort $f.Port -ErrorAction SilentlyContinue)

    $f.DockerPath = Find-DockerCli
    $f.DockerRunning = $false
    $f.ComposeVersion = $null
    $f.PortOwnedByTomes = $false
    if ($f.DockerPath) {
        $i = Invoke-Capture -File $f.DockerPath -Arguments @('info')
        $f.DockerRunning = ($i.Code -eq 0)
        $c = Invoke-Capture -File $f.DockerPath -Arguments @('compose', 'version', '--short')
        if ($c.Code -eq 0) { $f.ComposeVersion = $c.Text.Trim() }
        if ($f.DockerRunning -and $f.PortListening) {
            $o = Invoke-Capture -File $f.DockerPath -Arguments @('ps', '-q', '--filter', 'label=com.docker.compose.project=tusks-tomes-docker', '--filter', "publish=$($f.Port)")
            $f.PortOwnedByTomes = ($o.Code -eq 0 -and $o.Text.Trim().Length -gt 0)
        }
    }

    $f.NvidiaSmiText = $null
    $smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    if ($smi) {
        $n = Invoke-Capture -File $smi.Source
        if ($n.Code -eq 0) { $f.NvidiaSmiText = $n.Text }
    }

    $f.Hosts = @()
    foreach ($h in $Req.Hosts) {
        if ($h.Group -ne 'app' -and $h.Group -ne 'docker-windows') { continue }
        if ($h.Group -eq 'docker-windows' -and $f.DockerPath) { continue }
        $f.Hosts += @{ Group = $h.Group; Url = $h.Url; Why = $h.Why; Reachable = (Test-HostReachable $h.Url) }
    }
    return $f
}

function New-Check {
    param([string]$Id, [string]$Status, [string]$Label, [string]$Detail, [string]$Fix = '')
    [pscustomobject]@{ Id = $Id; Status = $Status; Label = $Label; Detail = $Detail; Fix = $Fix }
}

# Pure: facts in, checks out.
function Get-PreflightReport {
    param($Facts, $Req)
    $c = New-Object System.Collections.ArrayList
    $dockerHere = [bool]$Facts.DockerPath

    # Windows version
    $build = $Facts.OsBuild
    if ($Facts.OsProductType -ne 1) {
        [void]$c.Add((New-Check os problem 'Windows' "$($Facts.OsCaption) is a server edition, which Docker Desktop does not support" 'Use a PC with Windows 10 or 11.'))
    } elseif ($build -ge 22000) {
        if ($build -ge [int]$Req.MIN_WIN11_BUILD) { [void]$c.Add((New-Check os ok 'Windows' "$($Facts.OsCaption) (build $build)")) }
        else { [void]$c.Add((New-Check os problem 'Windows' "$($Facts.OsCaption) build $build is too old; Docker Desktop needs Windows 11 23H2 (build $($Req.MIN_WIN11_BUILD)) or newer" 'Settings > Windows Update > check for updates, then run this again.')) }
    } else {
        if ($build -ge [int]$Req.MIN_WIN10_BUILD) { [void]$c.Add((New-Check os ok 'Windows' "$($Facts.OsCaption) (build $build)")) }
        else { [void]$c.Add((New-Check os problem 'Windows' "$($Facts.OsCaption) build $build is too old; Docker Desktop needs Windows 10 22H2 (build $($Req.MIN_WIN10_BUILD)) or newer" 'Settings > Update & Security > Windows Update, install version 22H2, then run this again.')) }
    }

    # Processor
    switch ($Facts.Arch) {
        'AMD64' { [void]$c.Add((New-Check arch ok 'Processor' 'x86_64 (64-bit Intel or AMD)')) }
        'ARM64' { [void]$c.Add((New-Check arch warn 'Processor' 'Arm. Docker Desktop for Windows on Arm is an early-access build from Docker; Tomes is not tested there.')) }
        default { [void]$c.Add((New-Check arch problem 'Processor' "$($Facts.Arch) is not supported" 'Tomes needs a 64-bit PC.')) }
    }

    # Memory
    $needRam = [int]$Req.MIN_RAM_GB
    $ramGb = [math]::Round($Facts.RamBytes / 1GB, 1)
    if ($Facts.RamBytes -ge ($needRam * 1GB * 0.9)) { [void]$c.Add((New-Check ram ok 'Memory' "$ramGb GB")) }
    else { [void]$c.Add((New-Check ram warn 'Memory' "$ramGb GB; $needRam GB or more is recommended" 'Tomes can run, but transcription and big sessions may be slow or fail. Close other programs while it works.')) }

    # Disk
    $needDisk = [int]$Req.MIN_DISK_GB
    $freeGb = [math]::Round($Facts.SystemDriveFreeBytes / 1GB, 1)
    if ($Facts.SystemDriveFreeBytes -ge ($needDisk * 1GB)) { [void]$c.Add((New-Check disk ok 'Free disk space' "$freeGb GB free on $($Facts.SystemDrive) (need about $needDisk GB)")) }
    else {
        $st = if ($dockerHere) { 'warn' } else { 'problem' }
        [void]$c.Add((New-Check disk $st 'Free disk space' "$freeGb GB free on $($Facts.SystemDrive); Tomes needs about $needDisk GB" 'Free up space (Settings > System > Storage), then run this again.'))
    }

    # Virtualization
    if ($Facts.HypervisorPresent) { [void]$c.Add((New-Check virt ok 'Hardware virtualization' 'on (a hypervisor is already running)')) }
    elseif ($Facts.VirtFirmware -eq $true) { [void]$c.Add((New-Check virt ok 'Hardware virtualization' 'on')) }
    elseif ($Facts.VirtFirmware -eq $false) {
        [void]$c.Add((New-Check virt problem 'Hardware virtualization' 'turned off in your PC''s firmware (BIOS/UEFI)' 'A script cannot change this. Restart the PC, open its BIOS/UEFI setup (usually by pressing Del, F2 or F10 as it starts), turn on "Intel Virtualization Technology" or "SVM Mode" (AMD), save and restart. Your PC maker''s support page shows the exact key. Then run this again.'))
    } else { [void]$c.Add((New-Check virt warn 'Hardware virtualization' 'could not be read')) }

    # WSL 2
    $minWsl = ConvertTo-VersionOrNull $Req.MIN_WSL
    if (-not $Facts.WslExists) {
        [void]$c.Add((New-Check wsl missing 'WSL 2' 'not installed' 'The installer runs "wsl --install --no-distribution" (Microsoft''s own installer) after you agree. A restart may be needed.'))
    } elseif ($Facts.WslVersion) {
        $wv = ConvertTo-VersionOrNull $Facts.WslVersion
        if ($wv -and $wv -ge $minWsl) { [void]$c.Add((New-Check wsl ok 'WSL 2' "version $($Facts.WslVersion) (need $($Req.MIN_WSL) or newer)")) }
        else { [void]$c.Add((New-Check wsl missing 'WSL 2' "version $($Facts.WslVersion) is older than $($Req.MIN_WSL)" 'The installer runs "wsl --update" (Microsoft''s own updater) after you agree.')) }
    } elseif ($Facts.WslStatusOk) {
        [void]$c.Add((New-Check wsl missing 'WSL 2' 'an old built-in version, older than the one Docker needs' 'The installer runs "wsl --update" (Microsoft''s own updater) after you agree.'))
    } else {
        [void]$c.Add((New-Check wsl missing 'WSL 2' 'not set up yet' 'The installer runs "wsl --install --no-distribution" (Microsoft''s own installer) after you agree. A restart may be needed.'))
    }

    # winget
    if ($Facts.Winget) { [void]$c.Add((New-Check winget ok 'winget' 'available')) }
    else { [void]$c.Add((New-Check winget info 'winget' 'not available; the installer downloads Docker''s own installer instead')) }

    if ($Facts.LanmanStartMode -and $Facts.LanmanStartMode -ne 'Auto') {
        [void]$c.Add((New-Check lanman warn 'Server service' "set to $($Facts.LanmanStartMode); Docker Desktop wants it Automatic" 'Run services.msc, open "Server", set Startup type to Automatic.'))
    }

    # Docker
    if ($dockerHere) {
        [void]$c.Add((New-Check docker ok 'Docker' "installed ($($Facts.DockerPath))"))
        $min = ConvertTo-VersionOrNull $Req.MIN_COMPOSE
        $cv = ConvertTo-VersionOrNull $Facts.ComposeVersion
        if (-not $cv) { [void]$c.Add((New-Check compose missing 'Docker Compose' 'not found' 'Update Docker Desktop.')) }
        elseif ($cv -ge $min) { [void]$c.Add((New-Check compose ok 'Docker Compose' "$($Facts.ComposeVersion) (need $($Req.MIN_COMPOSE) or newer)")) }
        else { [void]$c.Add((New-Check compose problem 'Docker Compose' "$($Facts.ComposeVersion) is too old; Tomes needs $($Req.MIN_COMPOSE) or newer" 'Update Docker Desktop (its menu: Check for updates).')) }
        if ($Facts.DockerRunning) { [void]$c.Add((New-Check running ok 'Docker is running' 'yes')) }
        else { [void]$c.Add((New-Check running warn 'Docker is running' 'not right now; the launcher starts Docker Desktop')) }
    } else {
        [void]$c.Add((New-Check docker missing 'Docker' 'Docker Desktop is not installed' 'The installer downloads it from Docker''s own servers after you agree.'))
        [void]$c.Add((New-Check compose info 'Docker Compose' 'checked after Docker is installed'))
        [void]$c.Add((New-Check running info 'Docker is running' 'checked after Docker is installed'))
    }

    # Port
    $port = $Facts.Port
    if (-not $Facts.PortListening) { [void]$c.Add((New-Check port ok "Port $port" 'free')) }
    elseif ($Facts.PortOwnedByTomes) { [void]$c.Add((New-Check port ok "Port $port" 'in use by Tomes itself (already running; starting it again is fine)')) }
    else { [void]$c.Add((New-Check port problem "Port $port" 'already used by another program' 'Put TOMES_PORT=5181 in a file named .env beside Start-Tomes.bat (any free port works), then run this again.')) }

    # NVIDIA
    if ($Facts.NvidiaSmiText) {
        $cuda = Get-CudaVersion $Facts.NvidiaSmiText
        $minCuda = ConvertTo-VersionOrNull $Req.MIN_CUDA
        if (-not $cuda) { [void]$c.Add((New-Check gpu warn 'NVIDIA driver' 'present, but its CUDA version could not be read')) }
        elseif ($cuda -ge $minCuda) { [void]$c.Add((New-Check gpu ok 'NVIDIA driver' "supports CUDA $cuda (need $($Req.MIN_CUDA) or newer)")) }
        else { [void]$c.Add((New-Check gpu warn 'NVIDIA driver' "CUDA $cuda is older than the $($Req.MIN_CUDA) Tomes needs; transcription would run on the processor" 'Optional. Update the NVIDIA driver to use the card.')) }
    } else { [void]$c.Add((New-Check gpu info 'NVIDIA card' 'none found; transcription runs on the processor')) }

    # Internet
    foreach ($h in $Facts.Hosts) {
        if ($h.Reachable) { [void]$c.Add((New-Check ("net_" + ($h.Url -replace '^https://([^/]+).*', '$1' -replace '[^A-Za-z0-9]', '_')) ok 'Internet' "reached $($h.Why)")) }
        else {
            $st = if ($h.Group -eq 'app') { 'warn' } else { 'problem' }
            $id = if ($h.Group -eq 'app') { 'net_app' } else { 'docker_net' }
            [void]$c.Add((New-Check $id $st 'Internet' "cannot reach $($h.Why)" 'Check your connection, proxy or firewall; this address must be reachable. Then run this again.'))
        }
    }
    return , @($c)
}

function Get-Summary {
    param($Checks)
    $n = @{ ok = 0; missing = 0; problem = 0; warn = 0; info = 0 }
    foreach ($k in $Checks) { $n[$k.Status]++ }
    return $n
}

function Write-Report {
    param($Checks)
    Write-Host ''
    foreach ($k in $Checks) {
        $tag, $color = switch ($k.Status) {
            'ok' { '  ok   ', 'Green' }
            'missing' { 'MISSING', 'Yellow' }
            'problem' { 'PROBLEM', 'Red' }
            'warn' { ' note  ', 'Yellow' }
            default { ' info  ', 'Gray' }
        }
        Write-Host (' [{0}] {1}: {2}' -f $tag, $k.Label, $k.Detail) -ForegroundColor $color
        if ($k.Fix -and $k.Status -ne 'ok' -and $k.Status -ne 'info') { Write-Host ('            Fix: ' + $k.Fix) }
    }
    $n = Get-Summary $Checks
    Write-Host ''
    Write-Host (' Result: {0} ok, {1} missing, {2} problem(s), {3} note(s)' -f $n.ok, $n.missing, $n.problem, $n.warn)
}

# Problems that stop an install (the rest only stop starting Tomes).
$script:BlockingIds = @('os', 'arch', 'disk', 'virt', 'docker_net')
function Get-Blockers {
    param($Checks)
    return , @($Checks | Where-Object { $_.Status -eq 'problem' -and $script:BlockingIds -contains $_.Id })
}

# What the installer would add: the checks marked missing, as steps.
function Get-InstallPlan {
    param($Checks)
    $plan = @()
    $wsl = $Checks | Where-Object { $_.Id -eq 'wsl' -and $_.Status -eq 'missing' }
    if ($wsl) { $plan += $(if ($wsl.Detail -match 'older|old ') { 'wsl-update' } else { 'wsl-install' }) }
    $d = $Checks | Where-Object { $_.Id -eq 'docker' -and $_.Status -eq 'missing' }
    if ($d) { $plan += 'docker' }
    return , @($plan)
}
