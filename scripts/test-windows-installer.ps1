# Installs the last Electron release and then release/Juke-APM-Setup-win-x64.exe over it, and checks that the old
# app is gone, the data is still there and the new app starts. Changes the PC it runs on: made for the CI job
# windows-installer, do not run it on your own computer.
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'Only for CI: this installs and removes Juke APM.' }

function Check([string]$what, [bool]$ok) {
  if (-not $ok) { throw "FAILED: $what" }
  Write-Host "ok: $what"
}
function Run([string]$file, [string[]]$arguments) {
  $p = Start-Process $file -ArgumentList $arguments -PassThru
  if (-not $p.WaitForExit(180000)) { throw "$file did not finish" }
  Check "$(Split-Path $file -Leaf) $arguments exits with 0" ($p.ExitCode -eq 0)
}

$id = '05ab9605-7e2b-5c8e-a75f-0ba49be6a797'
$oldEntry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id"
$newEntry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Juke APM'
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$runName = 'electron.app.Juke APM'
$hasRun = { $null -ne (Get-ItemProperty $run -Name $runName -ErrorAction SilentlyContinue) }

# The Electron app, with data and launch at login. It is never started.
$old = Join-Path $env:RUNNER_TEMP 'electron-setup.exe'
Invoke-WebRequest 'https://github.com/aliemrevezir/juke-apm/releases/download/v0.2.0/Juke-APM-Setup-win-x64.exe' -OutFile $old
Run $old @('/S', '/currentuser')
Check 'the Electron app is installed' (Test-Path $oldEntry)
$oldDir = (Get-ItemProperty "HKCU:\Software\$id").InstallLocation
Check 'its folder is there' (Test-Path "$oldDir\Juke APM.exe")
$data = "$env:APPDATA\juke-apm"
New-Item -ItemType Directory -Force "$data\matches" | Out-Null
Set-Content "$data\settings.json" '{ "minSessionSec": 61 }'
if (-not (Test-Path $run)) { New-Item $run | Out-Null }
Set-ItemProperty $run -Name $runName -Value "`"$oldDir\Juke APM.exe`""

# The Tauri app over it
$setup = Resolve-Path 'release/Juke-APM-Setup-win-x64.exe'
Run $setup @('/S')
Check 'the Electron folder is gone' (-not (Test-Path "$oldDir\Juke APM.exe"))
Check 'the Electron uninstall entry is gone' (-not (Test-Path $oldEntry))
Check 'the launch-at-login entry is gone' (-not (& $hasRun))
Check 'the settings are still there' ((Get-Content "$data\settings.json" -Raw) -match '61')
Check 'the new uninstall entry is there' (Test-Path $newEntry)
$dir = (Get-ItemProperty $newEntry).InstallLocation.Trim('"')
$exe = "$dir\juke-apm.exe"
Check 'the new app is there' (Test-Path $exe)
$installed = (Get-ChildItem $dir -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ('installer {0:N1} MB, installed {1:N1} MB' -f ((Get-Item $setup).Length / 1MB), ($installed / 1MB))

# With a data folder of its own the app counts as a test build and sends nothing
$env:JUKE_APM_DATA_DIR = Join-Path $env:RUNNER_TEMP 'juke-data'
New-Item -ItemType Directory -Force $env:JUKE_APM_DATA_DIR | Out-Null
$app = Start-Process $exe -PassThru
Start-Sleep 15
$alive = -not $app.HasExited
Get-Content "$env:JUKE_APM_DATA_DIR\juke-apm.log"
Check 'the app is still running after 15 seconds' $alive
$log = Get-Content "$env:JUKE_APM_DATA_DIR\juke-apm.log" -Raw
Check 'the app came through its start' ($log -match 'startup: hidden=false')
Stop-Process $app -Force
Start-Sleep 2
Remove-Item Env:JUKE_APM_DATA_DIR

# Gone again, the data stays
Run "$dir\uninstall.exe" @('/S', "_?=$dir")
Check 'the new uninstall entry is gone' (-not (Test-Path $newEntry))
Check 'the app is gone' (-not (Test-Path $exe))
Check 'the settings survive uninstalling' (Test-Path "$data\settings.json")
