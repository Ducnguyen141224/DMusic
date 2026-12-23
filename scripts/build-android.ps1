param(
    [string[]]$Targets = @('aarch64', 'x86_64'),
    [switch]$Universal,
    [switch]$SkipLegacyUniversal
)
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
$targetMeta = @{
    aarch64 = @{ triple = 'aarch64-linux-android'; include = 'aarch64-linux-android'; flavor = 'arm64'; abi = 'arm64-v8a' }
    x86_64  = @{ triple = 'x86_64-linux-android';  include = 'x86_64-linux-android';  flavor = 'x86_64'; abi = 'x86_64' }
    armv7   = @{ triple = 'armv7-linux-androideabi'; include = 'arm-linux-androideabi'; flavor = 'arm'; abi = 'armeabi-v7a' }
    i686    = @{ triple = 'i686-linux-android';    include = 'i686-linux-android';    flavor = 'x86'; abi = 'x86' }
}
foreach ($target in $Targets) {
    if (-not $targetMeta.ContainsKey($target)) { throw "Unknown Android target: $target" }
    $meta = $targetMeta[$target]
    $bindgenArgs = '--sysroot="' + $sysroot + '" -isystem "' + $sysroot + '/usr/include/' + $meta.include + '"'
    Set-Item -LiteralPath ('Env:BINDGEN_EXTRA_CLANG_ARGS_' + ($meta.triple -replace '-','_')) -Value $bindgenArgs
}
# Never label a one-ABI or non-legacy combination as universal.
. (Join-Path $PSScriptRoot 'apk-abi.ps1')
$expectedTargetAbis = @($Targets | ForEach-Object { $targetMeta[$_].abi })
if ($Universal -or (-not $SkipLegacyUniversal -and $Targets.Count -gt 1)) {
    Assert-UniversalTargets $expectedTargetAbis
}
$buildArgs = @('run', 'tauri', '--', 'android', 'build', '--target') + $Targets + @('--apk')
if (-not $Universal) { $buildArgs += '--split-per-abi' }
$buildArgs += '--ci'
& npm @buildArgs
if ($LASTEXITCODE -ne 0) { throw 'Android build failed.' }

$output = 'releases\android'
New-Item -ItemType Directory -Force $output | Out-Null
$version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
$pubDate = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
$notes = if ($env:DMUSIC_RELEASE_NOTES) { $env:DMUSIC_RELEASE_NOTES } else { "DMusic v${version}" }
$baseUrl = "https://github.com/Ducnguyen141224/DMusic/releases/download/v${version}"

$artifacts = [ordered]@{}
$primaryUrl = $null
$primarySha256 = $null

if ($Universal) {
    $apkName = "DMusic_${version}_universal.apk"
    $apkSrc = 'src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk'
    if (-not (Test-Path -LiteralPath $apkSrc)) { throw "Missing universal APK: $apkSrc" }
    $apkDest = Join-Path $output $apkName
    Assert-ApkAbis $apkSrc $expectedTargetAbis -Exact
    Copy-Item -LiteralPath $apkSrc -Destination $apkDest -Force
    $primarySha256 = (Get-FileHash -LiteralPath $apkDest -Algorithm SHA256).Hash.ToLowerInvariant()
    $primaryUrl = "${baseUrl}/${apkName}"
} else {
    foreach ($target in $Targets) {
        $meta = $targetMeta[$target]
        $apkSrc = "src-tauri\gen\android\app\build\outputs\apk\$($meta.flavor)\release\app-$($meta.flavor)-release.apk"
        if (-not (Test-Path -LiteralPath $apkSrc)) { throw "Missing split APK for $($meta.abi): $apkSrc" }
        $apkName = "DMusic_${version}_$($meta.abi).apk"
        $apkDest = Join-Path $output $apkName
        Assert-ApkAbis $apkSrc @($meta.abi) -Exact
        Copy-Item -LiteralPath $apkSrc -Destination $apkDest -Force
        $sha256 = (Get-FileHash -LiteralPath $apkDest -Algorithm SHA256).Hash.ToLowerInvariant()
        $url = "${baseUrl}/${apkName}"
        $artifacts[$meta.abi] = [ordered]@{ url = $url; sha256 = $sha256 }
    }
    # Build a legacy universal APK from the already-compiled Rust .so libs so older
    # v0.5.5 clients (which ignore `artifacts`) never download the wrong ABI APK.
    if (-not $SkipLegacyUniversal -and $Targets.Count -gt 1) {
        $abiList = ($Targets | ForEach-Object { $targetMeta[$_].abi }) -join ','
        $archList = ($Targets | ForEach-Object { $targetMeta[$_].flavor }) -join ','
        $targetList = $Targets -join ','
        Push-Location 'src-tauri\gen\android'
        try {
            $gradleArgs = @(
                ':app:assembleUniversalRelease',
                '-x', ':app:rustBuildUniversalRelease',
                "-PabiList=$abiList",
                "-ParchList=$archList",
                "-PtargetList=$targetList",
                '--no-configuration-cache',
                '--console=plain'
            )
            foreach ($target in $Targets) {
                $flavor = $targetMeta[$target].flavor
                $cap = $flavor.Substring(0, 1).ToUpperInvariant() + $flavor.Substring(1)
                $gradleArgs += @('-x', ":app:rustBuild${cap}Release")
            }
            & .\gradlew.bat @gradleArgs
            if ($LASTEXITCODE -ne 0) { throw 'Legacy universal APK assembly failed.' }
        } finally {
            Pop-Location
        }
        $universalSrc = 'src-tauri\gen\android\app\build\outputs\apk\universal\release\app-universal-release.apk'
        if (-not (Test-Path -LiteralPath $universalSrc)) { throw "Missing universal APK: $universalSrc" }
        $universalName = "DMusic_${version}_universal.apk"
        $universalDest = Join-Path $output $universalName
        Assert-ApkAbis $universalSrc $expectedTargetAbis -Exact
        Copy-Item -LiteralPath $universalSrc -Destination $universalDest -Force
        $primarySha256 = (Get-FileHash -LiteralPath $universalDest -Algorithm SHA256).Hash.ToLowerInvariant()
        $primaryUrl = "${baseUrl}/${universalName}"
    } elseif ($artifacts.Contains('arm64-v8a')) {
        $primaryUrl = $artifacts['arm64-v8a'].url
        $primarySha256 = $artifacts['arm64-v8a'].sha256
    } elseif ($artifacts.Count -gt 0) {
        $first = $artifacts.GetEnumerator() | Select-Object -First 1
        $primaryUrl = $first.Value.url
        $primarySha256 = $first.Value.sha256
    }
}

if (-not $primaryUrl -or -not $primarySha256) {
    throw 'Could not determine primary Android APK for android-latest.json.'
}

$manifest = [ordered]@{
    version = $version
    notes = $notes
    pub_date = $pubDate
    url = $primaryUrl
    sha256 = $primarySha256
}
if ($artifacts.Count -gt 0) {
    $manifest['artifacts'] = $artifacts
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path (Resolve-Path $output).Path 'android-latest.json'), ($manifest | ConvertTo-Json -Depth 5), $utf8NoBom)
Write-Output "Android APK(s): $((Resolve-Path $output).Path)"

