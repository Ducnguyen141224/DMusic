param([string[]]$Targets = @('aarch64', 'x86_64'))
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$env:DMUSIC_NODE_BINARY = (Get-Command node.exe -ErrorAction Stop).Source
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) {
    $env:JAVA_HOME = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
}
if (-not $env:NDK_HOME) {
    $ndk = Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (-not $ndk) { throw 'Install an Android NDK in Android Studio first.' }
    $env:NDK_HOME = $ndk.FullName
}
if (-not $env:LIBCLANG_PATH) { $env:LIBCLANG_PATH = Join-Path $env:LOCALAPPDATA 'DMusic-build\clang\clang\native' }
if (-not (Test-Path -LiteralPath 'config\android-signing.local.properties')) { throw 'Missing release signing configuration. See RELEASE.md.' }
$sysroot = ((Join-Path $env:NDK_HOME 'toolchains\llvm\prebuilt\windows-x86_64\sysroot') -replace '\\','/')
$triples = @{ aarch64='aarch64-linux-android'; x86_64='x86_64-linux-android'; armv7='armv7-linux-androideabi'; i686='i686-linux-android' }
foreach ($target in $Targets) {
    if (-not $triples.ContainsKey($target)) { throw "Unknown Android target: $target" }
    $triple = $triples[$target]
    $includeTriple = if ($target -eq 'armv7') { 'arm-linux-androideabi' } else { $triple }
    $bindgenArgs = '--sysroot="' + $sysroot + '" -isystem "' + $sysroot + '/usr/include/' + $includeTriple + '"'
    Set-Item -LiteralPath ('Env:BINDGEN_EXTRA_CLANG_ARGS_' + ($triple -replace '-','_')) -Value $bindgenArgs
}
& npm run tauri -- android build --target @Targets --apk --ci
if ($LASTEXITCODE -ne 0) { throw 'Android build failed.' }
$output = 'releases\android'
New-Item -ItemType Directory -Force $output | Out-Null
$version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
$apkName = "DMusic_${version}_universal.apk"
$apkDest = Join-Path $output $apkName
Copy-Item -LiteralPath 'src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk' -Destination $apkDest -Force
$sha256 = (Get-FileHash -LiteralPath $apkDest -Algorithm SHA256).Hash.ToLowerInvariant()
$pubDate = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
$notes = if ($env:DMUSIC_RELEASE_NOTES) { $env:DMUSIC_RELEASE_NOTES } else { "DMusic v${version}" }
$manifest = [ordered]@{
    version = $version
    notes = $notes
    pub_date = $pubDate
    url = "https://github.com/Ducnguyen141224/dmusic-releases/releases/download/v${version}/${apkName}"
    sha256 = $sha256
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $output).Path 'android-latest.json'), ($manifest | ConvertTo-Json -Depth 4), $utf8NoBom)
Write-Output "Android APK: $((Resolve-Path $output).Path)"
