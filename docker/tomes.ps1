# Tusk's Tomes (Docker) for Windows.
#
#   tomes.ps1 start          start Tomes and open it in your browser, signed in
#   tomes.ps1 stop           stop it (everything you made is kept)
#   tomes.ps1 update         get the newest version, then start it
#   tomes.ps1 logs           watch what it prints (Ctrl+C stops watching)
#   tomes.ps1 login-claude   set up Claude Code (downloaded from Anthropic) and sign it in
#   tomes.ps1 login-codex    set up Codex (downloaded from OpenAI) and sign it in
#   tomes.ps1 newest-claude  move Claude Code to Anthropic's newest version (kept until tested-claude)
#   tomes.ps1 tested-claude  go back to the Claude Code version Tomes was tested with
#   tomes.ps1 choose-vault   optional: have Docker read your Input folder in place (or: choose-vault <folder>).
#                            Without it, pick the Input folder in Tomes and Docker keeps a copy.
#   tomes.ps1 choose-output  choose a folder for a second copy of everything Tomes makes (or: choose-output <folder>).
#                            If Tomes already saves into a folder of yours, this chooses that folder.
#   tomes.ps1 support        write one file about this install, to send when asking for help
#
# The .bat files beside this script run these for you; each one only calls this
# script with its command. It never deletes anything: your keys, library,
# recordings and logins live in Docker volumes that only you can remove.
#
# This is the one place that reads the .env file (Read-TomesEnv, below) and the
# one place that holds the launcher logic; tomes.sh is its twin for macOS and
# Linux, and the order of steps and the wording follow it.
#
# Plain ASCII on purpose: Windows PowerShell 5.1 reads a script without a
# byte-order mark in the PC's own code page. Targets Windows PowerShell 5.1.
#
# Every program it runs (docker, nvidia-smi, the folder window) is reached by
# name through Test-Program and the call operator, so its tests replace each
# with a PowerShell function of the same name and start no program at all
# (qa/launchers/windows/tomes.tests.ps1).
param(
    [string]$Command = 'start',
    [string]$Argument = ''
)

$ErrorActionPreference = 'Continue'
$script:Here = $PSScriptRoot

# The settings Tomes itself reads from the environment or from .env. Anything
# else in .env is Docker Compose's business.
$script:SettingNames = @('TOMES_PORT', 'TOMES_DATA', 'TOMES_LORE_DIR', 'TOMES_TUSKS_VAULT_DIR', 'TOMES_OBSIDIAN_VAULT', 'TOMES_COPY_DIR', 'TOMES_KEEP', 'TOMES_GPU')

# ---- Saying things -----------------------------------------------------------
function Say([string]$Text = '') { Write-Host (' ' + $Text) }
function Warn([string]$Text) { Write-Host (' [note] ' + $Text) }
# Prints the problem and stops this run; the end of the script turns it into exit code 1.
function Die([string]$Text) {
    Write-Host (' [error] ' + $Text)
    throw 'TOMES_STOP'
}
# Is this program on the PC? (One place to ask, so the tests can answer.)
function Test-Program([string]$Name) { return [bool](Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue) }

# ---- Settings: the .env beside this file, overridden by the environment ------
function Test-Utf16([byte[]]$Bytes) {
    if ($Bytes.Length -ge 2 -and (($Bytes[0] -eq 0xFF -and $Bytes[1] -eq 0xFE) -or ($Bytes[0] -eq 0xFE -and $Bytes[1] -eq 0xFF))) { return $true }
    $n = [math]::Min($Bytes.Length, 400)
    for ($i = 0; $i -lt $n; $i++) { if ($Bytes[$i] -eq 0) { return $true } }
    return $false
}

# THE reader of .env. Returns @{ Values = name -> value; Problems = lines it
# could not read; Utf16 = the file is UTF-16 }. Rules:
#   - the file is UTF-8; a byte-order mark is dropped
#   - blank lines and lines starting with # are skipped
#   - NAME = value: spaces around the name, the = and the value are dropped
#   - one pair of matching double or single quotes around the value is dropped
#     (a # after the closing quote is a comment); inside double quotes, \\, \"
#     and \$ are unescaped in a single pass
#   - on an unquoted value, a # that follows a space starts a comment
#   - names are not case-sensitive; a name given twice takes its last value
#   - a line that fits none of this is listed in Problems, never guessed at
function Read-TomesEnv([string]$Path) {
    $r = @{ Values = @{}; Problems = @(); Utf16 = $false }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $r }
    $bytes = [IO.File]::ReadAllBytes($Path)
    if (Test-Utf16 $bytes) { $r.Utf16 = $true; return $r }
    $text = (New-Object Text.UTF8Encoding($false)).GetString($bytes).TrimStart([char]0xFEFF)
    $n = 0
    foreach ($raw in ($text -split "\r?\n")) {
        $n++
        $line = $raw.Trim()
        if ($line -eq '' -or $line.StartsWith('#')) { continue }
        $m = [regex]::Match($line, '^([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$')
        if (-not $m.Success) { $r.Problems += @{ Line = $n; Text = $line; Why = 'it is not NAME=value' }; continue }
        $name = $m.Groups[1].Value
        $v = $m.Groups[2].Value.Trim()
        $dq = [regex]::Match($v, '^"((?:\\.|[^"\\])*)"\s*(#.*)?$')
        if ($dq.Success) { $v = [regex]::Replace($dq.Groups[1].Value, '\\([\\"$])', '$1') }
        else {
            $sq = [regex]::Match($v, "^'([^']*)'\s*(#.*)?$")
            if ($sq.Success) { $v = $sq.Groups[1].Value }
            elseif ($v.StartsWith('"') -or $v.StartsWith("'")) {
                $r.Problems += @{ Line = $n; Text = $line; Why = 'a quote is opened but not closed' }; continue
            } else { $v = ($v -replace '(^|\s+)#.*$', '').Trim() }
        }
        $r.Values[$name] = $v
    }
    return $r
}

$script:SettingsRead = $false
$script:UserSetData = $false
# Environment first, then .env, then the default. Whatever is chosen is put in
# this process's environment, which is how Docker Compose receives it.
function Import-Settings {
    if ($script:SettingsRead) { return }
    $script:SettingsRead = $true
    $e = Read-TomesEnv (Join-Path $script:Here '.env')
    if ($e.Utf16) {
        Die 'The file .env is saved as UTF-16 (Notepad''s "Unicode" choice), which Tomes cannot read. Open it in Notepad, choose File > Save As, set Encoding to UTF-8, and save it.'
    }
    foreach ($p in $e.Problems) {
        $first = ($p.Text -split '[\s=]')[0]
        if ($script:SettingNames -contains $first.ToUpper()) {
            Die ("Line $($p.Line) of .env could not be read ($($p.Why)): $($p.Text)`n         Write it as NAME=value, and put the value in quotes if it holds a # sign.")
        }
        Warn "Line $($p.Line) of .env was skipped ($($p.Why)): $($p.Text)"
    }
    foreach ($name in $script:SettingNames) {
        $cur = [Environment]::GetEnvironmentVariable($name)
        if ([string]::IsNullOrEmpty($cur) -and $e.Values.ContainsKey($name) -and $e.Values[$name] -ne '') {
            [Environment]::SetEnvironmentVariable($name, $e.Values[$name])
        }
    }
    $script:UserSetData = -not [string]::IsNullOrEmpty($env:TOMES_DATA)
    if (-not $env:TOMES_PORT) { $env:TOMES_PORT = '5180' }
    if (-not $env:TOMES_DATA) { $env:TOMES_DATA = Join-Path $script:Here 'data' }
    $env:TOMES_DATA = $env:TOMES_DATA -replace '/', '\'
}

# One setting as it is now, read without putting anything in the environment.
function Get-Setting([string]$Name, [string]$Default = '', $Read = $null) {
    $v = [Environment]::GetEnvironmentVariable($Name)
    if (-not $Read) { $Read = Read-TomesEnv (Join-Path $script:Here '.env') }
    if ([string]::IsNullOrEmpty($v) -and $Read.Values.ContainsKey($Name)) { $v = $Read.Values[$Name] }
    if ([string]::IsNullOrEmpty($v)) { $v = $Default }
    return $v
}

# A folder setting as an absolute path; relative ones are relative to the
# folder of this script, as Docker Compose reads them.
function Get-AbsDir([string]$Path) {
    $p = $Path -replace '/', '\'
    if ($p -eq '~' -or $p.StartsWith('~\')) { $p = $env:USERPROFILE + $p.Substring(1) }
    if ([IO.Path]::IsPathRooted($p)) { return $p }
    return (Join-Path $script:Here ($p -replace '^\.\\', ''))
}

# ---- Docker ------------------------------------------------------------------
# Docker Compose cannot use a folder whose path holds a % sign.
function Test-KitFolder {
    if ($script:Here.Contains('%')) {
        Die ("The folder these files are in has a % sign in its path:`n         $($script:Here)`n         Docker Compose cannot use a folder with a % in its path. Rename or move the folder (for example to C:\Tomes), then run this again.")
    }
}

function Find-DockerDesktop {
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path -LiteralPath $exe) { return $exe }
    return $null
}
function Test-DockerUp { $null = & docker info 2>$null; return ($LASTEXITCODE -eq 0) }

# Everything a command needs before it can ask Docker about Tomes.
function Initialize-Docker {
    Test-KitFolder
    Import-Settings
    Start-Docker
    Set-ComposeFiles
}
function Start-Docker {
    if (-not (Test-Program 'docker')) {
        Write-Host ' [missing] Docker Desktop is not installed.'
        Write-Host ''
        Say 'Install it from https://www.docker.com/products/docker-desktop/'
        Say 'then run this file again.'
        throw 'TOMES_STOP'
    }
    if (-not (Test-DockerUp)) {
        Say 'Starting Docker Desktop...'
        $exe = Find-DockerDesktop
        if ($exe) { Start-Process -FilePath $exe }
        $waited = 0
        while ($true) {
            Start-Sleep -Seconds 3
            $waited += 3
            if (Test-DockerUp) { break }
            if ($waited -ge 120) {
                Write-Host ' [error] Docker Desktop did not start within two minutes.'
                Say 'Open Docker Desktop yourself and read its message. README.md, under'
                Say '"If something goes wrong", has the fix for the common ones.'
                throw 'TOMES_STOP'
            }
        }
    }
}
# Does everything Tomes makes stay in Docker's own storage (inside), or go into
# folders of this PC (folder)? A new install keeps it inside; one that has a
# folder already stays with it. Needs Docker unless this folder says it.
function Test-TomesVolume([string]$Name) {
    $null = & docker volume inspect "tusks-tomes-docker_$Name" 2>$null
    return ($LASTEXITCODE -eq 0)
}
function Get-KeptWhere {
    $keep = Get-Setting 'TOMES_KEEP'
    if ($keep -eq 'inside' -or $keep -eq 'folder') { return $keep.ToLower() }
    # Once the settings are read, TOMES_DATA always has a value (Import-Settings).
    $chosen = if ($script:SettingsRead) { $script:UserSetData } else { (Get-Setting 'TOMES_DATA') -ne '' }
    if ($chosen -or (Get-Setting 'TOMES_LORE_DIR') -or (Get-Setting 'TOMES_TUSKS_VAULT_DIR')) { return 'folder' }
    # The folder first: pasting the one line makes the inside volumes, even
    # where it then stops because the work is in a folder.
    if (Test-Path -LiteralPath (Join-Path $script:Here 'data') -PathType Container) { return 'folder' }
    if (-not (Test-TomesVolume 'tomes-output') -and (Test-TomesVolume 'tomes-home')) { return 'folder' }
    return 'inside'
}

# Build from source when this folder is inside it; otherwise download.
function Set-ComposeFiles {
    $script:Files = @('-f', 'compose.yaml')
    if ((Test-Path -LiteralPath (Join-Path $script:Here 'image\Dockerfile')) -and (Test-Path -LiteralPath (Join-Path (Split-Path -Parent $script:Here) 'package.json'))) {
        $script:Files += @('-f', 'compose.build.yaml')
    }
    # Decided once and recorded, so that a folder added or lost later cannot
    # switch an install to the other place, where its Library would look empty.
    $script:Keep = Get-KeptWhere
    if ((Get-Setting 'TOMES_KEEP') -ne $script:Keep) { Set-EnvLine 'TOMES_KEEP' $script:Keep }
    if ($script:Keep -eq 'inside') { $script:Files += @('-f', 'compose.inside.yaml') }
}
# docker compose with this run's -f files. The Quiet one hides Docker's
# error text; use it only where the caller reads the exit code.
function Invoke-Dc { $f = $script:Files; & docker compose @f @args }
function Invoke-DcQuiet { $f = $script:Files; & docker compose @f @args 2>$null }
function Get-FirstLine($Lines) { foreach ($l in @($Lines)) { $t = "$l".Trim(); if ($t -ne '') { return $t } }; return '' }

# ---- NVIDIA card -------------------------------------------------------------
# The driver must support CUDA 12.4 or newer, the version inside the image.
function Test-CudaOk {
    $text = (@(& nvidia-smi 2>$null) -join "`n")
    # Newer drivers label it "CUDA UMD Version", older ones "CUDA Version".
    $m = [regex]::Match($text, 'CUDA[A-Za-z ]*Version:\s*(\d+)\.(\d+)')
    if (-not $m.Success) { return $false }
    $major = [int]$m.Groups[1].Value; $minor = [int]$m.Groups[2].Value
    return ($major -gt 12 -or ($major -eq 12 -and $minor -ge 4))
}
function Use-Gpu {
    if ($env:TOMES_GPU -ieq 'off') { return $false }
    if (-not (Test-Program 'nvidia-smi')) { return $false }
    $null = & nvidia-smi 2>$null
    if ($LASTEXITCODE -ne 0) { return $false }
    if (-not (Test-CudaOk)) {
        Warn 'Your NVIDIA driver is too old for the transcription engine (it needs CUDA 12.4 or newer; see the CUDA version at the top of nvidia-smi). Install the latest NVIDIA driver to transcribe on the card (a recent driver also avoids other GPU problems). Until then transcription runs on the processor.'
        return $false
    }
    return $true
}

# ---- Folders -----------------------------------------------------------------
function Initialize-Folders {
    # This folder, so the log can say where the launchers are (compose.yaml, TOMES_KIT_DIR_LABEL).
    $env:TOMES_KIT_DIR_LABEL = $script:Here
    if ($script:Keep -eq 'inside') {
        foreach ($name in 'TOMES_COPY_DIR', 'TOMES_OBSIDIAN_VAULT') {
            $v = [Environment]::GetEnvironmentVariable($name)
            if ([string]::IsNullOrEmpty($v)) { continue }
            $v = Get-AbsDir $v
            if (-not (Test-Path -LiteralPath $v -PathType Container)) { Die "$name in .env names a folder that does not exist: $v" }
            # In full: Docker takes a bare name for storage of its own.
            [Environment]::SetEnvironmentVariable($name, $v)
        }
        return
    }
    $script:Data = Get-AbsDir $env:TOMES_DATA
    foreach ($d in 'Sessions', 'diagnose', 'Tusks-Lore', 'tusks-vault', 'obsidian-vault') {
        $p = Join-Path $script:Data $d
        try { [void][IO.Directory]::CreateDirectory($p) } catch { Die "Could not create $p." }
    }
    foreach ($name in 'TOMES_LORE_DIR', 'TOMES_TUSKS_VAULT_DIR', 'TOMES_OBSIDIAN_VAULT') {
        $v = [Environment]::GetEnvironmentVariable($name)
        if ([string]::IsNullOrEmpty($v)) { continue }
        if (-not (Test-Path -LiteralPath (Get-AbsDir $v) -PathType Container)) {
            Die "$name in .env names a folder that does not exist: $($v -replace '/', '\')"
        }
    }
    # Tomes sees its Output folder as /tomes/Tusks-Lore. The owner knows it by
    # its place on this PC, so it is handed to Docker Compose for the Folders
    # card to show (compose.yaml, TOMES_LORE_DIR_LABEL). Display only: Tomes
    # never opens a folder by it, and nothing is written to .env.
    $lore = [Environment]::GetEnvironmentVariable('TOMES_LORE_DIR')
    $loreHere = if ([string]::IsNullOrEmpty($lore)) { Join-Path $script:Data 'Tusks-Lore' } else { Get-AbsDir $lore }
    $env:TOMES_LORE_DIR_LABEL = $loreHere
    # The Input folder the same way (compose.yaml, TOMES_INPUT_DIR_LABEL).
    $vault = [Environment]::GetEnvironmentVariable('TOMES_OBSIDIAN_VAULT')
    $env:TOMES_INPUT_DIR_LABEL = if ([string]::IsNullOrEmpty($vault)) { Join-Path $script:Data 'obsidian-vault' } else { Get-AbsDir $vault }
    # The diagnosis folder the same way (compose.yaml, TOMES_DIAGNOSE_DIR_LABEL).
    $env:TOMES_DIAGNOSE_DIR_LABEL = Join-Path $script:Data 'diagnose'
}

# Docker Desktop names a Windows folder /run/desktop/mnt/host/d/some/path or
# /host_mnt/d/some/path (some versions D:\some\path). Returns D:\some\path, or
# $null when the text is not a folder of this PC.
function ConvertTo-WindowsPath([string]$Source) {
    $s = $Source.Trim() -replace '\\', '/'
    $m = [regex]::Match($s, '^(?:/run/desktop/mnt/host|/host_mnt|/mnt/host|/mnt)/([A-Za-z])(/.*)?$')
    if (-not $m.Success) { $m = [regex]::Match($s, '^([A-Za-z]):(/.*)?$') }
    if (-not $m.Success) { return $null }
    return ($m.Groups[1].Value.ToUpper() + ':' + ($m.Groups[2].Value -replace '/', '\'))
}

# A second copy of this folder shares the compose project, so starting it
# would recreate Tomes on its own, empty data folder. Stops only when Tomes
# already keeps its data in another folder that still exists, and the data
# folder was not chosen on purpose (TOMES_DATA). Whenever it cannot tell, it
# lets the start go on.
function Test-OtherCopy {
    if ($script:Keep -ne 'folder' -or $script:UserSetData) { return }
    $cid = Get-FirstLine (Invoke-DcQuiet ps -a -q tomes)
    if (-not $cid) { return }
    $source = Get-FirstLine (& docker inspect -f '{{range .Mounts}}{{if eq .Destination `/tomes/Tusks-Tomes/Sessions`}}{{.Source}}{{end}}{{end}}' $cid 2>$null)
    if (-not $source) { return }
    $other = ConvertTo-WindowsPath $source
    if (-not $other) { return }
    $mine = Join-Path $script:Data 'Sessions'
    if ($other.TrimEnd('\') -ieq $mine.TrimEnd('\')) { return }
    if (-not (Test-Path -LiteralPath $other -PathType Container)) { return }
    $folder = Split-Path -Parent $other.TrimEnd('\')
    Write-Host " [error] Tusk's Tomes already keeps its data in another folder:"
    Write-Host "           $folder"
    Write-Host "         Starting it from this folder would switch it to this folder's empty data,"
    Write-Host '         and your sessions and lore would seem to disappear. Start Tomes from the'
    Write-Host '         folder you used before. To use that data from here on purpose, set'
    Write-Host "         TOMES_DATA in this folder's .env to the folder above."
    throw 'TOMES_STOP'
}

# ---- Commands ----------------------------------------------------------------
function Get-VersionIn($Lines) { return [regex]::Match((@($Lines) -join "`n"), '"version"\s*:\s*"([^"]*)"').Groups[1].Value }
# Docker starts the Tomes it built last, whatever this folder now holds. When a
# newer ZIP was unpacked over this folder, that is still the old one, so build
# what is here first. With nothing built yet, the start builds it by itself.
function Build-IfOlder {
    if ($script:Files -notcontains 'compose.build.yaml') { return }
    $here = Get-VersionIn (Get-Content -LiteralPath (Join-Path (Split-Path -Parent $script:Here) 'package.json'))
    $image = Get-FirstLine (Invoke-DcQuiet config --images)
    if (-not $here -or -not $image) { return }
    $built = Get-VersionIn (& docker run --rm --pull never --entrypoint cat $image /tomes/build.json 2>$null)
    if (-not $built -or $built -eq $here) { return }
    Say "This folder holds Tomes $here, and Docker still has $built. Building $here, which takes a few minutes..."
    Invoke-Dc build
    if ($LASTEXITCODE -ne 0) { Warn "Tomes $here could not be built. The message above says why. Starting Tomes $built as before; run this again to try again." }
}

function Invoke-Start {
    Initialize-Docker
    Initialize-Folders
    $port = $env:TOMES_PORT
    $gpu = Use-Gpu
    Test-OtherCopy
    Build-IfOlder

    Write-Host ''
    Say 'Starting Tusk''s Tomes (the first start downloads or builds it, which takes a while)...'
    $failed = $false
    if ($gpu) {
        Invoke-Dc -f compose.gpu.yaml up -d
        if ($LASTEXITCODE -eq 0) {
            Say '[ok] Transcription will use the NVIDIA card.'
        } else {
            Warn 'Docker could not use the NVIDIA card; starting without it. Transcription will run on the processor.'
            Invoke-Dc up -d
            $failed = ($LASTEXITCODE -ne 0)
        }
    } else {
        Invoke-Dc up -d
        $failed = ($LASTEXITCODE -ne 0)
    }
    if ($failed) { Die 'Docker could not start Tusk''s Tomes. The message above says why.' }

    # Wait until it answers (up to three minutes).
    $cid = Get-FirstLine (Invoke-DcQuiet ps -q tomes)
    if (-not $cid) { Die 'Docker could not start Tusk''s Tomes. The message above says why.' }
    $waited = 0
    while ($true) {
        # No quote or space inside the argument: Windows PowerShell 5.1 and
        # PowerShell 7 pass those to a program differently.
        $h = Get-FirstLine (& docker inspect -f '{{.State.Health.Status}}' $cid 2>$null)
        if ($h -eq 'healthy') { break }
        if ($waited -ge 180) { Die 'Tusk''s Tomes did not become ready. Run Logs-Tomes.bat to see why.' }
        Start-Sleep -Seconds 1
        $waited += 1
    }

    # Can it save into every folder it needs? (An older image's gate has no
    # such check, and would start a second Tomes.)
    $refused = ''
    foreach ($l in @(Invoke-DcQuiet exec -T tomes sh -c 'if grep -q -- --check-writable /tomes/gate/gate.mjs; then node /tomes/gate/gate.mjs --check-writable; fi')) {
        $t = "$l".Trim()
        if ($t -ne '') { $refused += ' ' + $t }
    }
    if ($refused -ne '') {
        Warn "Tusk's Tomes is running but cannot save into:$refused"
        Say 'Check that Docker Desktop may use those folders: Settings,'
        Say 'Resources, File sharing. See README.md, "If something goes wrong".'
    }

    # Claude Code and Codex are not shipped in the image; the Login launchers
    # download them. After an update this puts the tested version back in
    # place for anyone already signed in.
    Invoke-Dc exec -T tomes sh -c 'if command -v tomes-fetch >/dev/null; then tomes-fetch refresh; fi'
    if ($LASTEXITCODE -ne 0) { Warn 'Could not bring Claude Code or Codex up to date. Run its Login launcher to try again.' }

    # Sign this browser in and open Tomes. The token is never printed.
    $token = ((@(Invoke-DcQuiet exec -T tomes node /tomes/gate/gate.mjs --print-token) -join '') -replace "[\r\n]", '').Trim()
    if (-not $token) { Die 'Could not read the sign-in token. Run Logs-Tomes.bat to see why.' }
    # Set TOMES_NO_BROWSER=1 to start Tomes without opening a browser window.
    if (-not $env:TOMES_NO_BROWSER) { Start-Process -FilePath "http://localhost:$port/?tomes_token=$token" }

    Say ''
    Say "READY - Tusk's Tomes is running at http://localhost:$port"
    Say 'It keeps running in Docker until you stop it, and starts again with Docker.'
}

function Invoke-Stop {
    Initialize-Docker
    Invoke-Dc stop
    if ($LASTEXITCODE -ne 0) { Die 'Docker could not stop Tusk''s Tomes. The message above says why.' }
    Write-Host ''
    Say 'Tusk''s Tomes is stopped. Start it again with Start-Tomes.bat.'
    Say 'Your keys, library, recordings and logins are kept.'
}

# A copy built from source gets the newest source first: git pull in a clone.
# A ZIP download has no newer source to get, so it says where that is.
function Update-Source {
    $root = Split-Path -Parent $script:Here
    if (-not (Test-Path -LiteralPath (Join-Path $root '.git'))) {
        Say 'This folder was not downloaded with Git, so Tomes builds the version that is in it.'
        Say 'For a newer one, download the newest ZIP from the Tusk''s Tomes page, unpack it over'
        Say 'this folder (keep .env and data), then start Tomes.'
        return
    }
    if (-not (Test-Program 'git')) { Die 'Git is not installed, so Tomes cannot get its newest version. Install Git, or download the newest ZIP.' }
    # Files of your own do not block an update: git pull --ff-only refuses on its own if one would be overwritten.
    $changed = @(& git -C $root status --porcelain --untracked-files=no 2>$null)
    if ($changed.Count -gt 0) {
        Write-Host ' [error] These files that belong to Tomes have been edited, so nothing was updated:'
        foreach ($line in $changed) { Write-Host "           $line" }
        Die 'Copy out anything you want to keep, then undo those edits (git checkout -- .) and try again.'
    }
    Say 'Getting the newest Tusk''s Tomes...'
    & git -C $root pull --ff-only
    if ($LASTEXITCODE -ne 0) { Die 'The update did not complete. Nothing was changed.' }
}

function Invoke-Update {
    Initialize-Docker
    if ($script:Files -contains 'compose.build.yaml') {
        Update-Source
        Say 'Building Tusk''s Tomes from this folder''s source...'
        Invoke-Dc build --pull
    } else {
        Say 'Downloading the newest Tusk''s Tomes...'
        Invoke-Dc pull
    }
    if ($LASTEXITCODE -ne 0) { Die 'The update did not complete. Nothing was changed.' }
    Invoke-Start
}

function Invoke-Logs {
    Initialize-Docker
    Invoke-Dc logs -f --tail 200
}

function Invoke-ToolVersion([string]$Which, [string]$Tool) {
    Initialize-Docker
    if (-not (Get-FirstLine (Invoke-DcQuiet ps -q tomes))) { Die 'Start Tusk''s Tomes first.' }
    Invoke-Dc exec -T tomes tomes-fetch $Which $Tool
    if ($LASTEXITCODE -ne 0) { Die 'Claude Code was not moved; the lines above say why. If this copy of Tomes is older than its launchers, run Update Tomes first.' }
}

function Invoke-Login([string]$Tool) {
    Initialize-Docker
    if (-not (Get-FirstLine (Invoke-DcQuiet ps -q tomes))) { Die 'Start Tusk''s Tomes first.' }
    $null = Invoke-DcQuiet exec -T tomes sh -c 'command -v tomes-fetch'
    if ($LASTEXITCODE -ne 0) { Die 'This copy of Tomes is older than its launchers. Run Update Tomes, then try again.' }
    # The first time, this downloads the tool, then runs its own sign-in. The
    # fetcher prints the instructions and the status.
    Write-Host ''
    Invoke-Dc exec -it -w /tmp tomes tomes-fetch login $Tool
    if ($LASTEXITCODE -ne 0) { Die 'The sign-in did not finish. Run this again to try again.' }
    Write-Host ''
    Say 'Then press Check again in Tomes'' Settings.'
}

# ---- Folder choosers (Input in place, Output) --------------------------------
# Opens Windows' Explorer-style folder window (IFileOpenDialog with
# FOS_PICKFOLDERS) in a single-threaded apartment, falling back to WinForms'
# FolderBrowserDialog tree if COM fails. Returns the chosen path, or '' on
# cancel. One helper for every launcher that asks for a folder.
function Select-Folder([string]$Title) {
    $file = Join-Path $env:TEMP ('tomes-folder-pick-' + [Guid]::NewGuid().ToString('N') + '.txt')
    $env:TOMES_PICKFILE = $file
    $env:TOMES_PICKTITLE = $Title
    $script = @'
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms | Out-Null
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0 }
$owner.Show()
$picked = ''
try {
    Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class TusksFileOpenDialog {}
[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksShellItem {
  void BindToHandler(); void GetParent();
  [PreserveSig] int GetDisplayName(uint sigdn, out IntPtr name);
  void GetAttributes(); void Compare();
}
[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface TusksFileDialog {
  [PreserveSig] int Show(IntPtr parent);
  void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
  void SetOptions(uint fos); void GetOptions(out uint fos);
  void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
  void SetFileName(); void GetFileName();
  void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
  void SetOkButtonLabel(); void SetFileNameLabel();
  void GetResult(out TusksShellItem item);
}
public static class TusksFolderWindow {
  public static string Pick(string title, IntPtr owner) {
    var d = (TusksFileDialog)new TusksFileOpenDialog();
    uint o; d.GetOptions(out o);
    d.SetOptions(o | 0x20 | 0x40); // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    d.SetTitle(title);
    if (d.Show(owner) != 0) return "";
    TusksShellItem item; d.GetResult(out item);
    IntPtr p; if (item.GetDisplayName(0x80058000, out p) != 0) return ""; // SIGDN_FILESYSPATH
    try { return Marshal.PtrToStringUni(p); } finally { Marshal.FreeCoTaskMem(p); }
  }
}
"@
    $picked = [TusksFolderWindow]::Pick($env:TOMES_PICKTITLE, $owner.Handle)
} catch {
    $f = New-Object System.Windows.Forms.FolderBrowserDialog
    $f.Description = $env:TOMES_PICKTITLE
    $f.ShowNewFolderButton = $true
    if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { $picked = $f.SelectedPath }
} finally {
    $owner.Close()
    $owner.Dispose()
}
if ($picked) { [IO.File]::WriteAllText($env:TOMES_PICKFILE, $picked, (New-Object Text.UTF8Encoding($false))) }
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    & powershell -NoProfile -STA -NonInteractive -EncodedCommand $encoded
    $env:TOMES_PICKFILE = $null
    $env:TOMES_PICKTITLE = $null
    if (-not (Test-Path -LiteralPath $file)) { return '' }
    $picked = [IO.File]::ReadAllText($file, (New-Object Text.UTF8Encoding($false)))
    Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue
    return $picked
}

# Rewrites .env: every line except NAME stays exactly as it was (byte for
# byte); the new setting is added at the end.
function Set-EnvLine([string]$Name, [string]$Value) {
    $file = Join-Path $script:Here '.env'
    $latin1 = [Text.Encoding]::GetEncoding(28591)
    $old = ''
    if (Test-Path -LiteralPath $file) {
        $bytes = [IO.File]::ReadAllBytes($file)
        if (Test-Utf16 $bytes) {
            Die 'The file .env is saved as UTF-16 (Notepad''s "Unicode" choice), which Tomes cannot read. Open it in Notepad, choose File > Save As, set Encoding to UTF-8, and save it. Then choose the folder again.'
        }
        $old = $latin1.GetString($bytes)
    }
    $old = [regex]::Replace($old, '(?im)^(?:\xEF\xBB\xBF)?[ \t]*' + [regex]::Escape($Name) + '[ \t]*=[^\r\n]*(\r\n|\n|$)', '')
    $crlf = "`r`n"
    if ($old.Length -gt 0 -and -not $old.EndsWith("`n")) { $old += $crlf }
    $line = $Name + '=' + $Value + $crlf
    $utf8 = New-Object Text.UTF8Encoding($false)
    [IO.File]::WriteAllBytes($file, [byte[]]($latin1.GetBytes($old) + $utf8.GetBytes($line)))
}

function Invoke-ChooseFolder([string]$EnvName, [string]$Label, [string]$ClosingLine, [string]$Folder = '') {
    $chosen = $Folder
    # The .bat hands the folder over in the environment, so that a path ending
    # in a backslash survives the command line.
    if (-not $chosen) { $chosen = $env:TOMES_CHOOSE_ARG }
    if (-not $chosen) {
        Write-Host ''
        Say "A window will open: choose your $Label."
        $chosen = Select-Folder "Choose your $Label"
    }
    $chosen = "$chosen".Trim().Trim([char]34)
    if ($chosen.Length -gt 3) { $chosen = $chosen.TrimEnd([char]92, [char]47) }
    if ($chosen -eq '') { Write-Host ''; Say 'Nothing changed.'; return }
    if ($chosen -eq '~' -or $chosen.StartsWith('~/') -or $chosen.StartsWith('~\')) { $chosen = $env:USERPROFILE + $chosen.Substring(1) }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($script:StartDir, $chosen))
    if (-not (Test-Path -LiteralPath $full -PathType Container)) { Die "That folder does not exist: $full" }
    $chosenFwd = $full.Replace('\', '/')
    # Double-quote and escape \, " and $ so Docker Compose reads the path literally.
    $value = '"' + $chosenFwd.Replace('\', '\\').Replace('"', '\"').Replace('$', '\$') + '"'
    Set-EnvLine $EnvName $value
    Say "Your $Label is now: $chosenFwd"
    if ([Environment]::GetEnvironmentVariable($EnvName)) { Warn "$EnvName is also set in your environment and wins over .env; remove it there." }

    $running = $false
    if ((Test-Program 'docker') -and (Test-DockerUp)) {
        Set-ComposeFiles
        $running = [bool](Get-FirstLine (Invoke-DcQuiet ps -q tomes))
    }
    if ($running) {
        Write-Host ''
        Say 'Restarting Tusk''s Tomes so it can see the folder...'
        try { Invoke-Start } catch {
            if ($_.Exception.Message -eq 'TOMES_STOP') {
                Write-Host ''
                Write-Host ' [error] Tusk''s Tomes did not restart, so it cannot see the folder yet. Fix the problem above, then run Start-Tomes.bat.'
            }
            throw
        }
    } else {
        Write-Host ''
        Say 'Start Tusk''s Tomes with Start-Tomes.bat to use it.'
    }
    Say ''
    Say $ClosingLine
}

# Input folder, read in place (optional): mounted from TOMES_OBSIDIAN_VAULT in
# .env (the name is older than the Input folder and is kept so existing
# settings still work).
function Invoke-ChooseVault([string]$Folder = '') {
    Invoke-ChooseFolder 'TOMES_OBSIDIAN_VAULT' 'Input folder' 'In Tomes: Campaign > Input folder (Tomes reads this folder in place).' $Folder
}

# Where everything stays inside Docker, the folder for the second copy
# (TOMES_COPY_DIR). Otherwise the Output folder, where Tomes saves chronicles
# and cleaned transcripts (TOMES_LORE_DIR).
function Invoke-ChooseOutput([string]$Folder = '') {
    # Only a folder nothing was started from needs Docker to answer this.
    if (-not (Get-Setting 'TOMES_KEEP') -and -not (Test-Path -LiteralPath (Join-Path $script:Here 'data'))) { Start-Docker }
    if ((Get-KeptWhere) -eq 'inside') {
        Invoke-ChooseFolder 'TOMES_COPY_DIR' 'folder for the second copy' 'Everything stays inside Docker, and Tomes now keeps a second copy in this folder by itself. In Tomes: Settings > Storage and backup.' $Folder
        return
    }
    Invoke-ChooseFolder 'TOMES_LORE_DIR' 'Output folder' 'In Tomes: Settings > Storage and backup > Output folder (Tomes saves chronicles and transcripts here).' $Folder
}

# ---- Support bundle ------------------------------------------------------------
# One text file that says enough about this install for a problem to be
# reproduced on another computer. It can be made when Docker is stopped or
# Tomes will not start, which is when it is needed, so no step may end it.
# It asks Docker for named facts only (`docker info` whole carries the
# computer's name), lists the settings in .env by name without their values,
# and everything written goes through Hide-Private. tomes.sh writes the same
# file with the same headings.

# A folder as a pattern that finds it written with either slash, in any case.
function Get-FolderPattern([string]$Folder) { return '(?i)' + ([regex]::Escape($Folder.TrimEnd('\', '/')) -replace '\\\\', '[\\/]') }

# Take out what should not leave the computer: this folder and the home
# folder (both carry the user's name), any other user's folder, sign-in
# tokens, API keys and e-mail addresses.
function Hide-Private([string]$Text) {
    $t = $Text
    $t = [regex]::Replace($t, (Get-FolderPattern $script:Here), '<this folder>')
    if ($env:USERPROFILE) { $t = [regex]::Replace($t, (Get-FolderPattern $env:USERPROFILE), '<home>') }
    $t = [regex]::Replace($t, '(?i)([A-Z]:[\\/]Users[\\/])[^\\/\s"]+', '$1<you>')
    $t = [regex]::Replace($t, '/(Users|home|host/[a-z]/Users|host_mnt/[a-z]/Users)/[^/\s"]+', '/$1/<you>')
    $t = [regex]::Replace($t, '(tomes_token=)[A-Za-z0-9_-]+', '$1<removed>')
    $t = [regex]::Replace($t, '(tomes_gate[_0-9]*=)[A-Za-z0-9_-]+', '$1<removed>')
    $t = [regex]::Replace($t, 'sk-[A-Za-z0-9_-]{16,}', '<key removed>')
    $t = [regex]::Replace($t, 'AIza[A-Za-z0-9_-]{20,}', '<key removed>')
    $t = [regex]::Replace($t, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '<e-mail removed>')
    # A recording's tracks carry players' Discord names and account numbers. The
    # last four rules are the ones Tomes uses for its own log (logged.ts).
    $audio = 'aac|flac|m4a|mp3|ogg|opus|wav'
    $t = [regex]::Replace($t, '(Error: )[^\r\n]*( is not audio Tomes can read| could not be unzipped)', '$1<file>$2')
    $t = [regex]::Replace($t, '(ffmpeg to read )[^\r\n]*(\. Check that)', '$1<file>$2')
    $t = [regex]::Replace($t, '(fileName: )[^\r\n]*', '$1<file>')
    $t = [regex]::Replace($t, "(?i)[0-9]+[-_][^\]\[\\/`"'():\r\n]*\.($audio)\b", '<file>.$1')
    $t = [regex]::Replace($t, "(?i)[^\]\[\\/`"'()\s]+\.($audio)\b", '<file>.$1')
    $t = [regex]::Replace($t, '(?:[0-9]{17,20}|u_[0-9a-f]+)([\\/])u_', '<track>$1u_')
    $t = [regex]::Replace($t, '[0-9]{17,20}', '<account>')
    return $t
}

# One fact: what the command prints, or that it could not be read.
function Get-Fact([string]$Label, [scriptblock]$Read) {
    $out = ''
    try { $out = (@(& $Read 2>$null | ForEach-Object { "$_" }) -join "`n").Trim() } catch { $out = '' }
    if ($out -eq '') { return "${Label}: (not available)" }
    return "${Label}: $out"
}

function Get-SupportReport {
    $lines = New-Object System.Collections.ArrayList
    function Add([string]$Text) { [void]$lines.Add($Text) }
    function Section([string]$Title) { [void]$lines.Add(''); [void]$lines.Add("==== $Title ====") }

    Add "Tusk's Tomes (Docker): support bundle"
    Add ('Made ' + [DateTime]::UtcNow.ToString('yyyy-MM-dd HH:mm') + ' UTC by tomes.ps1')
    Add 'Folder names, audio file names, Discord account numbers, sign-in tokens, API keys and e-mail addresses were taken out.'
    Add 'Read it before you send it: the log may name your sessions and files.'

    Section 'This computer'
    Add ('System: ' + [Environment]::OSVersion.VersionString + ' ' + $env:PROCESSOR_ARCHITECTURE + ', PowerShell ' + $PSVersionTable.PSVersion)
    if (Test-Program 'nvidia-smi') {
        Add (Get-Fact 'NVIDIA card (name, driver, memory)' { & nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader })
    } else { Add 'NVIDIA card: none found' }

    Section 'Docker'
    if (-not (Test-Program 'docker')) {
        Add 'Docker: not installed, or not on the PATH'
        return $lines
    }
    Add (Get-Fact 'Client' { & docker version --format '{{.Client.Version}}' })
    Add (Get-Fact 'Engine' { & docker version --format '{{.Server.Version}}' })
    Add (Get-Fact 'Compose' { & docker compose version --short })
    Add (Get-Fact 'Runs on' { & docker info --format '{{.OperatingSystem}}, {{.OSType}}/{{.Architecture}}, {{.NCPU}} processors, {{.MemTotal}} bytes of memory' })

    Section 'Settings'
    $e = Read-TomesEnv (Join-Path $script:Here '.env')
    Add ('Port: ' + (Get-Setting 'TOMES_PORT' '5180' $e))
    Add ('Graphics card: ' + (Get-Setting 'TOMES_GPU' 'auto' $e))
    $kept = Get-KeptWhere
    Add ("Work is kept in: $kept (second copy: " + $(if (Get-Setting 'TOMES_COPY_DIR' '' $e) { 'yes' } else { 'no' }) + ')')
    if ($e.Utf16) { Add 'The .env file is saved as UTF-16, which Tomes cannot read.' }
    elseif (Test-Path -LiteralPath (Join-Path $script:Here '.env')) {
        Add ('Named in .env (values left out): ' + ((@($e.Values.Keys | Sort-Object) -join ' ')))
        if ($e.Problems.Count -gt 0) { Add ('Lines of .env that could not be read: ' + (@($e.Problems | ForEach-Object { $_.Line }) -join ', ')) }
    } else { Add 'There is no .env file.' }

    Section "Tusk's Tomes"
    # The project is named in compose.yaml, so this finds Tomes whichever
    # files started it.
    $cid = Get-FirstLine (& docker compose -f compose.yaml ps -a -q tomes 2>$null)
    if (-not $cid) {
        Add 'No Tomes container: it has not been started, or Docker is not running.'
        return $lines
    }
    Add (Get-Fact 'Image' { & docker inspect -f '{{.Config.Image}}' $cid })
    $image = Get-FirstLine (& docker inspect -f '{{.Image}}' $cid 2>$null)
    Add ('Image id: ' + $(if ($image) { $image } else { '(not available)' }))
    Add (Get-Fact 'Image built' { & docker image inspect -f '{{.Created}}' $image })
    Add (Get-Fact 'State' { & docker inspect -f '{{.State.Status}}, health {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}, restarted {{.RestartCount}} times, started {{.State.StartedAt}}' $cid })
    Add (Get-Fact 'Tomes version' { & docker compose -f compose.yaml exec -T tomes node -p 'require(''/tomes/Tusks-Tomes/package.json'').version' })
    Add (Get-Fact 'Tomes build' { & docker compose -f compose.yaml exec -T tomes cat /tomes/build.json })
    Add (Get-Fact 'Claude Code' { & docker compose -f compose.yaml exec -T tomes tomes-fetch status claude })
    Add (Get-Fact 'Codex' { & docker compose -f compose.yaml exec -T tomes tomes-fetch status codex })

    Section 'What Tomes printed (the last 300 lines)'
    $log = @(& docker compose -f compose.yaml logs --no-color --tail 300 2>&1 | ForEach-Object { "$_" })
    if ($log.Count -gt 0) { foreach ($l in $log) { Add $l } } else { Add '(not available)' }

    Section "The app's latest diagnosis"
    $latest = Join-Path (Get-AbsDir (Get-Setting 'TOMES_DATA' (Join-Path $script:Here 'data') $e)) 'diagnose\latest.md'
    $copied = Join-Path ([IO.Path]::GetTempPath()) ('tomes-latest-' + [Guid]::NewGuid().ToString('N') + '.md')
    if ($kept -eq 'inside') {
        # `docker cp` reads it from a stopped Tomes too.
        $latest = $copied
        $null = & docker cp "${cid}:/tomes/Tusks-Tomes/.diagnose/latest.md" $latest 2>$null
    }
    # Tomes writes a plain file. A link is not followed: it would be read on this
    # PC, outside the container. Windows PowerShell doesn't name every kind of link
    # as one, and Windows may refuse to open it or a file another program holds.
    if ((Test-Path -LiteralPath $latest -PathType Leaf) -and (Get-Item -LiteralPath $latest -Force).LinkType -ne 'SymbolicLink') {
        try { foreach ($l in [IO.File]::ReadAllLines($latest, (New-Object Text.UTF8Encoding($false)))) { Add $l } }
        catch { Add 'It is there, but Windows could not read it. To add one: in Tomes, open Diagnostics and make a new diagnosis bundle, then run this again.' }
    } else { Add 'None yet. To add one: in Tomes, open Diagnostics and make a diagnosis bundle, then run this again.' }
    Remove-Item -LiteralPath $copied -ErrorAction SilentlyContinue
    return $lines
}

function Invoke-Support {
    $name = 'tomes-support-' + [DateTime]::Now.ToString('yyyyMMdd-HHmmss') + '.txt'
    Say 'Gathering what describes this install...'
    $text = Hide-Private ((@(Get-SupportReport) -join "`r`n") + "`r`n")
    try { [IO.File]::WriteAllText((Join-Path $script:Here $name), $text, (New-Object Text.UTF8Encoding($false))) }
    catch { Die "Could not write $name in this folder." }
    Say "Wrote $name, beside the launchers."
    Say "It holds Docker's and Tomes' versions, your settings' names, the last lines Tomes"
    Say "printed and the app's latest diagnosis. Folder names, audio file names, Discord"
    Say 'account numbers, sign-in tokens, API keys and e-mail addresses were taken out. Read it before you send it.'
}

# ---- Run ---------------------------------------------------------------------
# One command, from start to exit code, left in $script:ExitCode: 0 done, 1
# stopped with a message already printed, 2 not a command. The code is not
# returned: a function's result is everything printed inside it, and what
# Docker prints must reach the window as it comes.
function Invoke-Tomes([string]$Command = 'start', [string]$Argument = '') {
    $script:SettingsRead = $false
    $script:StartDir = [Environment]::CurrentDirectory
    $savedLocation = Get-Location
    $savedEncoding = $null
    try { $savedEncoding = [Console]::OutputEncoding; [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false) } catch { }
    $code = 0
    try {
        Set-Location -LiteralPath $script:Here
        [Environment]::CurrentDirectory = $script:Here
        switch ($Command) {
            'start' { Invoke-Start }
            'stop' { Invoke-Stop }
            'update' { Invoke-Update }
            'logs' { Invoke-Logs; $code = [int]$LASTEXITCODE }
            'login-claude' { Invoke-Login 'claude' }
            'login-codex' { Invoke-Login 'codex' }
            'newest-claude' { Invoke-ToolVersion 'newest' 'claude' }
            'tested-claude' { Invoke-ToolVersion 'tested' 'claude' }
            'choose-vault' { Invoke-ChooseVault $Argument }
            'choose-output' { Invoke-ChooseOutput $Argument }
            'support' { Invoke-Support }
            default {
                Write-Host ' Usage: tomes.ps1 start | stop | update | logs | login-claude | login-codex | newest-claude | tested-claude | choose-vault [folder] | choose-output [folder] | support'
                $code = 2
            }
        }
    } catch {
        if ($_.Exception.Message -ne 'TOMES_STOP') { Write-Host (' [error] Something went wrong: ' + $_.Exception.Message) }
        $code = 1
    } finally {
        [Environment]::CurrentDirectory = $script:StartDir
        Set-Location -LiteralPath $savedLocation.Path
        if ($savedEncoding) { try { [Console]::OutputEncoding = $savedEncoding } catch { } }
    }
    $script:ExitCode = $code
}

# The command as typed. Windows PowerShell 5.1's -File hands a first word that
# starts with a dash (-h, --help) to $args, leaving -Command at its default,
# start; that word is the command, so it gets the usage, as in tomes.sh.
function Resolve-TomesCommand([string]$Command, [bool]$Given, [object[]]$Extra) {
    if (-not $Given -and $Extra -and $Extra.Count -gt 0) { return [string]$Extra[0] }
    return $Command
}

# Dot-sourcing this file only loads the functions: the installer's checks use
# Read-TomesEnv, and the tests call Invoke-Tomes.
if ($MyInvocation.InvocationName -ne '.') {
    Invoke-Tomes (Resolve-TomesCommand $Command $PSBoundParameters.ContainsKey('Command') $args) $Argument
    exit $script:ExitCode
}
