param([string]$Serial = 'emulator-5554')
$ErrorActionPreference = 'Stop'
if (-not $Serial.StartsWith('emulator-')) { throw 'Run this integration test on an isolated emulator, not a personal device.' }
$projectRoot = Split-Path -Parent $PSScriptRoot
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr' }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$env:ANDROID_SERIAL = $Serial
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
& $adb -s $Serial get-state
if ($LASTEXITCODE -ne 0) { throw "Emulator $Serial is not running." }
Push-Location (Join-Path $projectRoot 'src-tauri\gen\android')
try {
    & .\gradlew.bat :app:connectedUniversalReleaseAndroidTest -x :app:rustBuildUniversalRelease '-PabiList=arm64-v8a,x86_64' '-ParchList=arm64,x86_64' '-PtargetList=aarch64,x86_64' --no-configuration-cache --console=plain
    if ($LASTEXITCODE -ne 0) { throw 'Android integration test failed.' }
} finally { Pop-Location }
