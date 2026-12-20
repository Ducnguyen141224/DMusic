$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
& (Join-Path $PSScriptRoot 'prepare-windows-runtime.ps1')
$clang = (Get-Command clang.exe -ErrorAction Stop).Source
$llvmRoot = Split-Path -Parent (Split-Path -Parent $clang)
if (-not $env:LIBCLANG_PATH) {
    $candidate = Join-Path $env:LOCALAPPDATA 'DMusic-build\clang\clang\native'
    if (Test-Path -LiteralPath (Join-Path $candidate 'libclang.dll')) { $env:LIBCLANG_PATH = $candidate }
}
$env:BINDGEN_EXTRA_CLANG_ARGS = '--target=x86_64-w64-windows-gnu -isystem "' + ($llvmRoot -replace '\\','/') + '/include"'
if (-not $env:TAURI_SIGNING_PRIVATE_KEY -and (Test-Path -LiteralPath 'config\updater.key')) {
    $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -LiteralPath 'config\updater.key' -Raw)
    if ($null -eq $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '' }
}
& npm run tauri -- build --ci
if ($LASTEXITCODE -ne 0) { throw 'Windows build failed.' }
$installerScript = Get-Content 'src-tauri\target\release\nsis\x64\installer.nsi' -Raw
if ($installerScript -notmatch 'File\s+/a\s+"/oname=WebView2Loader\.dll"') { throw 'Installer is missing the WebView2 loader.' }
$output = 'releases\windows'
New-Item -ItemType Directory -Force $output | Out-Null
$version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
Get-ChildItem 'src-tauri\target\release\bundle\nsis' -Filter "*_${version}_x64-setup.exe" | Copy-Item -Destination $output -Force
Get-ChildItem 'src-tauri\target\release\bundle\nsis' -Filter "*_${version}_x64-setup.exe.sig" | Copy-Item -Destination $output -Force

$exeName = "DMusic_${version}_x64-setup.exe"
$sigPath = Join-Path $output "${exeName}.sig"
if (Test-Path -LiteralPath $sigPath) {
    $sig = (Get-Content -LiteralPath $sigPath -Raw).Trim()
    $pubDate = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $notes = if ($env:DMUSIC_RELEASE_NOTES) { $env:DMUSIC_RELEASE_NOTES } else { "DMusic v${version}" }
    $manifest = [ordered]@{
        version = $version
        notes = $notes
        pub_date = $pubDate
        platforms = [ordered]@{
            'windows-x86_64' = [ordered]@{
                signature = $sig
                url = "https://github.com/Ducnguyen141224/dmusic-releases/releases/download/v${version}/${exeName}"
            }
        }
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText((Join-Path (Resolve-Path $output).Path 'latest.json'), ($manifest | ConvertTo-Json -Depth 5), $utf8NoBom)
}
Write-Output "Windows installer: $((Resolve-Path $output).Path)"
