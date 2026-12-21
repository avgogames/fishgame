<#
  FishTank installer for Windows 10 and 11. Needs no administrator rights.

    install-windows.cmd                   install or update, start, open the browser
    install-windows.cmd -Lan              also reachable from other devices on your network
    install-windows.cmd -Port 8080        use another port (default 3000)
    install-windows.cmd status            is it running?
    install-windows.cmd stop | start      stop or start it
    install-windows.cmd uninstall         remove it (asks before deleting drawings)

  (Or: powershell -ExecutionPolicy Bypass -File deploy\install-windows.ps1 ...)

  Installs into %LOCALAPPDATA%\FishTank and registers a Scheduled Task that
  starts FishTank, hidden, when you sign in and restarts it if it crashes.
  Uses winget to install Node.js LTS if Node 22.5 or newer is missing.
#>
param(
  [ValidateSet('install', 'uninstall', 'status', 'start', 'stop')]
  [string]$Command = 'install',
  [switch]$Lan,
  [ValidateRange(80, 65535)]
  [int]$Port = 0
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$TaskName = 'FishTank'
$Base     = Join-Path $env:LOCALAPPDATA 'FishTank'
$App      = Join-Path $Base 'app'
$Data     = Join-Path $Base 'data'
$Logs     = Join-Path $Base 'logs'
$EnvFile  = Join-Path $Base 'settings.env'
$Runner   = Join-Path $Base 'run.ps1'
$PidFile  = Join-Path $Base 'fishtank.pid'
$Src      = Split-Path -Parent $PSScriptRoot

function Say($msg)  { Write-Host "==> $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "Error: $msg" -ForegroundColor Red; exit 1 }

function Get-Setting($name) {
  if (-not (Test-Path $EnvFile)) { return $null }
  $line = Get-Content $EnvFile | Where-Object { $_ -like "$name=*" } | Select-Object -Last 1
  if ($line) { return $line.Substring($name.Length + 1) } else { return $null }
}
function Set-Setting($name, $value) {
  $lines = @(Get-Content $EnvFile | Where-Object { $_ -notlike "$name=*" }) + "$name=$value"
  Set-Content -Path $EnvFile -Value $lines -Encoding ASCII
}
function Get-Port { $p = Get-Setting 'PORT'; if ($p) { $p } else { '3000' } }

function Test-Healthy {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "http://127.0.0.1:$(Get-Port)/api/health"
    return $r.StatusCode -eq 200
  } catch { return $false }
}

function New-Secret($bytes) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return -join ($b | ForEach-Object { $_.ToString('x2') })
}

# Node >= 22.5 is required for the built-in SQLite module.
function Test-NodeOk($exe) {
  try {
    $v = (& $exe -v) -replace '^v', ''
    $a, $b = $v.Split('.')[0..1] | ForEach-Object { [int]$_ }
    return ($a -gt 22) -or ($a -eq 22 -and $b -ge 5)
  } catch { return $false }
}
function Find-Node {
  $candidates = @()
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) { $candidates += $cmd.Source }
  $candidates += (Join-Path $env:ProgramFiles 'nodejs\node.exe')
  $candidates += (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
  foreach ($c in $candidates) { if ($c -and (Test-Path $c) -and (Test-NodeOk $c)) { return $c } }
  return $null
}

function Stop-FishTank {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  if (Test-Path $PidFile) {
    $id = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($id) { Stop-Process -Id ([int]$id) -Force -ErrorAction SilentlyContinue }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  }
}

function Start-FishTank {
  if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
    Fail 'FishTank is not installed. Run the installer without arguments first.'
  }
  Stop-FishTank
  Start-ScheduledTask -TaskName $TaskName
  Say 'Waiting for FishTank to start...'
  for ($i = 0; $i -lt 30; $i++) { if (Test-Healthy) { return }; Start-Sleep 1 }
  Fail "it did not start. Look at $Logs\fishtank.log"
}

function Install-FishTank {
  if (-not ((Test-Path (Join-Path $Src 'package.json')) -and (Test-Path (Join-Path $Src 'server\index.js')))) {
    Fail 'run this from the unpacked fishtank folder.'
  }

  $node = Find-Node
  if (-not $node) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      Fail 'Node.js 22.5 or newer is needed. Install the LTS version from https://nodejs.org and run this again.'
    }
    Say 'Installing Node.js LTS with winget...'
    winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
    $node = Find-Node
    if (-not $node) { Fail 'Node.js was installed but could not be found. Open a new terminal and run this again.' }
  }
  Say "Using Node $(& $node -v) at $node"
  $nodeDir = Split-Path -Parent $node
  $npm = Join-Path $nodeDir 'npm.cmd'
  if (-not (Test-Path $npm)) { Fail "npm not found next to $node" }

  New-Item -ItemType Directory -Force -Path $App, $Data, $Logs | Out-Null

  # Settings: created once, then kept across updates. A fixed cookie secret keeps
  # each visitor's "my fish" after restarts.
  if (-not (Test-Path $EnvFile)) {
    $p = if ($Port) { $Port } else { 3000 }
    Set-Content -Path $EnvFile -Encoding ASCII -Value @(
      "PORT=$p", 'HOST=127.0.0.1',
      "COOKIE_SECRET=$(New-Secret 32)", "ADMIN_TOKEN=$(New-Secret 24)")
    # Only you can read the settings file (it holds the secrets).
    icacls $EnvFile /inheritance:r /grant:r "$($env:USERNAME):F" | Out-Null
  }
  if ($Port) { Set-Setting 'PORT' $Port }
  if ($Lan)  { Set-Setting 'HOST' '0.0.0.0' }

  Stop-FishTank
  Say 'Copying the app...'
  robocopy $Src $App /MIR /NFL /NDL /NJH /NJS /NP /XD node_modules data dist backups .git /XF .env | Out-Null
  if ($LASTEXITCODE -ge 8) { Fail "copying failed (robocopy code $LASTEXITCODE)" }

  Say 'Installing dependencies...'
  $env:Path = "$nodeDir;$env:Path"
  Push-Location $App
  try {
    & $npm ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error
    if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed' }
  } finally { Pop-Location }

  # The runner loads settings, starts Node hidden, and restarts it after a crash.
  $q = { param($s) "'" + ($s -replace "'", "''") + "'" }
  Set-Content -Path $Runner -Encoding UTF8 -Value @"
`$ErrorActionPreference = 'Continue'
Get-Content $(& $q $EnvFile) | ForEach-Object {
  if (`$_ -match '^([A-Z_]+)=(.*)$') { Set-Item -Path "env:`$(`$Matches[1])" -Value `$Matches[2] }
}
`$env:DATA_DIR = $(& $q $Data)
while (`$true) {
  `$p = Start-Process -FilePath $(& $q $node) -ArgumentList '--disable-warning=ExperimentalWarning','server/index.js' ``
        -WorkingDirectory $(& $q $App) -WindowStyle Hidden -PassThru ``
        -RedirectStandardOutput $(& $q "$Logs\fishtank.log") -RedirectStandardError $(& $q "$Logs\fishtank-error.log")
  Set-Content -Path $(& $q $PidFile) -Value `$p.Id
  `$p.WaitForExit()
  if (`$p.ExitCode -eq 0) { break }
  Start-Sleep -Seconds 5
}
"@

  $action   = New-ScheduledTaskAction -Execute 'powershell.exe' `
                -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Runner`""
  $trigger  = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
                -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'FishTank shared aquarium' -Force | Out-Null

  Start-FishTank
  $url = "http://localhost:$(Get-Port)"
  Say "FishTank is running at $url"
  if ((Get-Setting 'HOST') -eq '0.0.0.0') {
    $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
          Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
          Select-Object -First 1 -ExpandProperty IPAddress
    if ($ip) { Say "Other devices on your network: http://${ip}:$(Get-Port)  (click Allow if Windows Firewall asks about Node.js)" }
  }
  Write-Host "    Data:     $Data"
  Write-Host "    Settings: $EnvFile  (admin token is in here)"
  Write-Host "    Logs:     $Logs"
  Write-Host '    It starts automatically when you sign in. Stop it with: install-windows.cmd stop'
  Start-Process $url
}

function Uninstall-FishTank {
  Stop-FishTank
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $App, $Runner -ErrorAction SilentlyContinue
  Say 'Removed the app and its startup task.'
  if (Test-Path $Data) {
    $answer = Read-Host "Also delete all drawings and the database in $Data? This cannot be undone. Type `"delete`" to confirm"
    if ($answer -eq 'delete') { Remove-Item -Recurse -Force $Base; Say 'Deleted all FishTank data.' }
    else { Say "Kept your data in $Data (reinstalling will pick it up)." }
  }
}

switch ($Command) {
  'install'   { Install-FishTank }
  'uninstall' { Uninstall-FishTank }
  'start'     { Start-FishTank; Say "Running at http://localhost:$(Get-Port)" }
  'stop'      { Stop-FishTank; Say 'Stopped. It will start again when you next sign in.' }
  'status'    { if (Test-Healthy) { Say "Running at http://localhost:$(Get-Port)" } else { Say 'Not running.' } }
}
