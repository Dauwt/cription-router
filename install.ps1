# Cription Router installer for Windows.
#
#   irm https://raw.githubusercontent.com/Dauwt/cription-router/main/install.ps1 | iex
#
# Downloads the latest release, checks it against the published checksums, installs it to
# %LOCALAPPDATA%\Programs\Cription Router, adds it to your PATH, and sets it up to start in the
# background when you log in. No administrator rights needed. Run it again to update.
#
# Options (set before running):
#   $env:CRIPTION_ROUTER_VERSION = "0.1.0"   install a specific version
#   $env:CRIPTION_ROUTER_NO_OPEN = "1"       don't open the web UI when done

# Everything runs inside a function: under `irm | iex`, `exit` would close the user's window.
function Install-CriptionRouter {
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is much faster without the progress bar

function Fail($message) { throw $message }

# Windows PowerShell 5.1 may default to old TLS versions that GitHub refuses.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$repo = 'Dauwt/cription-router'
$installDir = if ($env:CRIPTION_ROUTER_INSTALL_DIR) { $env:CRIPTION_ROUTER_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\Cription Router' }

$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
switch ($arch) {
    'AMD64' { $arch = 'amd64' }
    'ARM64' { $arch = 'arm64' }
    default { Fail "no Windows build for this processor ($arch)." }
}
$asset = "cription-router-windows-$arch.zip"

if ($env:CRIPTION_ROUTER_DOWNLOAD_BASE) {
    $base = $env:CRIPTION_ROUTER_DOWNLOAD_BASE
} elseif ($env:CRIPTION_ROUTER_VERSION) {
    $base = "https://github.com/$repo/releases/download/v$($env:CRIPTION_ROUTER_VERSION.TrimStart('v'))"
} else {
    $base = "https://github.com/$repo/releases/latest/download"
}

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("cription-router-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    Write-Host "Downloading $asset ..."
    try {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile (Join-Path $tmp $asset)
        Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile (Join-Path $tmp 'checksums.txt')
    } catch {
        Fail "couldn't download $base/$asset ($($_.Exception.Message))"
    }

    $line = Get-Content (Join-Path $tmp 'checksums.txt') | Where-Object { $_ -match ("\s" + [regex]::Escape($asset) + '$') } | Select-Object -First 1
    if (-not $line) { Fail "$asset isn't listed in checksums.txt" }
    $expected = ($line -split '\s+')[0].ToLowerInvariant()
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $asset)).Hash.ToLowerInvariant()
    if ($expected -ne $actual) { Fail "checksum mismatch for $asset (the download may be damaged); nothing was installed" }

    $unpacked = Join-Path $tmp 'unpacked'
    Expand-Archive -Path (Join-Path $tmp $asset) -DestinationPath $unpacked -Force

    $exe = Join-Path $installDir 'cription-router.exe'
    $updating = Test-Path $exe
    if ($updating) {
        # A running copy locks its files; stop it before replacing them.
        & $exe service stop *> $null
        Start-Sleep -Seconds 1
    }
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
    foreach ($file in 'cription-router.exe', 'cription-routerw.exe', 'LICENSE', 'README.md') {
        $source = Join-Path $unpacked $file
        if (Test-Path $source) { Copy-Item $source (Join-Path $installDir $file) -Force }
    }
    try { Unblock-File -Path (Join-Path $installDir '*.exe') } catch {} # clear the downloaded-file mark
} finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

Write-Host "Installed $(& $exe version) to $installDir"

# Add to the user's PATH so `cription-router` works in new terminals.
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not (($userPath -split ';') -contains $installDir)) {
    $newPath = if ([string]::IsNullOrEmpty($userPath)) { $installDir } else { "$userPath;$installDir" }
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    Write-Host "Added $installDir to your PATH (new terminals will see it)."
}

$serviceArgs = @('service', 'install')
if ($env:CRIPTION_ROUTER_NO_OPEN) { $serviceArgs += '-no-open' }
& $exe @serviceArgs
if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Cription Router is installed, but it couldn't be set up to run in the background."
    Write-Host "You can still start it with: `"$exe`""
    return
}

Write-Host ""
if ($updating) {
    Write-Host "Updated. Your accounts and settings are unchanged."
} else {
    Write-Host "Next: open the address above, choose a password, and connect your accounts."
}
}

try {
    Install-CriptionRouter
} catch {
    Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
}
