# Offline test; no SDK, signing keys, gh binary, repository, or network access required.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
. (Join-Path $PSScriptRoot 'apk-abi.ps1')
$publish = Join-Path $PSScriptRoot 'publish-release.ps1'
$version = (Get-Content (Join-Path $PSScriptRoot '../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json).version
$testDir = Join-Path ([IO.Path]::GetTempPath()) ("dmusic-apk-test-" + [Guid]::NewGuid())
New-Item -ItemType Directory $testDir | Out-Null
$repo = 'offline-test/fixtures'
$baseUrl = "https://github.com/$repo/releases/download/v$version"
$manifest = Join-Path $testDir 'android-latest.json'
$universal = "DMusic_${version}_universal.apk"
$arm = "DMusic_${version}_arm64-v8a.apk"
$x64 = "DMusic_${version}_x86_64.apk"
$armCore = 'lib/arm64-v8a/libdmusic_core.so'
$x64Core = 'lib/x86_64/libdmusic_core.so'
$script:passed = 0
$ghCalls = New-Object System.Collections.Generic.List[string]
function gh { # Shadows gh for the entire test including the publish entry point.
    $ghCalls.Add(($args[0..1] -join ' '))
    if (($args[0..1] -join ' ') -ne 'release view') { throw 'Unexpected network operation' }
    $global:LASTEXITCODE = 0
}
function Write-Apk([string]$Name, [string[]]$Entries) {
    $dest = Join-Path $testDir $Name
    $stream = [IO.File]::Open($dest, [IO.FileMode]::Create)
    try {
        $zip = New-Object IO.Compression.ZipArchive($stream, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($path in $Entries) {
                $entry = $zip.CreateEntry($path)
                $content = $entry.Open()
                try { $content.WriteByte(1) } finally { $content.Dispose() }
            }
        } finally { $zip.Dispose() }
    } finally { $stream.Dispose() }
}
function Entry([string]$Name) {
    return @{ url = "$baseUrl/$Name"; sha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $testDir $Name)).Hash.ToLowerInvariant() }
}
function Write-Manifest([string]$Name, [hashtable]$Artifacts) {
    $m = Entry $Name
    $m.version = $version
    if ($Artifacts) { $m.artifacts = $Artifacts }
    $utf8 = New-Object Text.UTF8Encoding($false)
    [IO.File]::WriteAllText($manifest, ($m | ConvertTo-Json -Depth 5), $utf8)
}
function Check([string]$Name, [scriptblock]$Body, [string]$ExpectedError = '') {
    $caught = ''
    try { & $Body | Out-Null } catch { $caught = $_.Exception.Message }
    if ($ExpectedError) {
        if (-not $caught -or $caught -notmatch $ExpectedError) { throw "FAIL ${Name}: unexpected result '$caught'" }
    } elseif ($caught) { throw "FAIL ${Name}: $caught" }
    $script:passed++
    Write-Output "PASS: $Name"
}
Push-Location
try {
    $windowsExe = "DMusic_${version}_x64-setup.exe"
    foreach ($file in @($windowsExe, "${windowsExe}.sig")) {
        [IO.File]::WriteAllText((Join-Path $testDir $file), 'offline')
    }
    $windowsManifest = @{
        version = $version
        platforms = @{
            'windows-x86_64' = @{
                url = "$baseUrl/$windowsExe"
                signature = 'offline'
                sha256 = (Get-FileHash -LiteralPath (Join-Path $testDir $windowsExe) -Algorithm SHA256).Hash.ToLowerInvariant()
            }
        }
    }
    [IO.File]::WriteAllText((Join-Path $testDir 'latest.json'), ($windowsManifest | ConvertTo-Json -Depth 4))
    $common = @{ Repo = $repo; ManifestPath = $manifest; AndroidDir = $testDir; WindowsDir = $testDir }
    Write-Apk $arm @($armCore)
    Write-Apk $x64 @($x64Core)
    Write-Apk $universal @($armCore, $x64Core)
    $split = @{ 'arm64-v8a' = (Entry $arm); 'x86_64' = (Entry $x64) }
    Write-Manifest $universal $split
    Check 'valid dual-ABI + split manifest' { & $publish @common -ValidateOnly }
    Check 'existing release immutable' { & $publish @common } 'already exists'
    if (($ghCalls -join ',') -ne 'release view') { throw 'Existing release must not be changed.' }
    Check 'universal requires both default targets' { Assert-UniversalTargets @('arm64-v8a') } 'must include both'
    Write-Apk $universal @($armCore, 'lib/x86_64/libother.so')
    Write-Manifest $universal $split
    Check 'unrelated x86 library is not a DMusic core' { & $publish @common -ValidateOnly } 'missing lib/x86_64/libdmusic_core'
    Check 'single-ABI opt-in cannot bless a fake universal' { & $publish @common -AllowSingleAbiPrimary -ValidateOnly } 'missing lib/x86_64/libdmusic_core'
    Write-Apk $universal @($armCore, 'lib/x86_64/libDMUSIC_CORE.so')
    Write-Manifest $universal $split
    Check 'APK paths are case-sensitive' { & $publish @common -ValidateOnly } 'missing lib/x86_64/libdmusic_core'
    Write-Apk $universal @($armCore, $x64Core, $x64Core)
    Write-Manifest $universal $split
    Check 'duplicate core rejected' { & $publish @common -ValidateOnly } 'empty or duplicate'
    Write-Apk $universal @($armCore, $x64Core)
    Write-Apk $arm @($armCore, $x64Core)
    Write-Manifest $universal @{ 'arm64-v8a' = (Entry $arm) }
    Check 'split cannot carry extra ABIs' { & $publish @common -ValidateOnly } 'unexpected ABI'
    Write-Manifest $universal @{ 'arm64-v8a' = (Entry $x64) }
    Check 'split filename must match declared ABI' { & $publish @common -ValidateOnly } 'Unexpected APK name'
    Write-Apk $arm @($armCore)
    Write-Manifest $arm @{}
    Check 'split primary must be opted in' { & $publish @common -ValidateOnly } 'non-universal'
    Check 'valid explicit split primary' { & $publish @common -AllowSingleAbiPrimary -ValidateOnly }
    Write-Apk $arm @($x64Core)
    Write-Manifest $arm @{}
    Check 'wrong-architecture explicit split primary' { & $publish @common -AllowSingleAbiPrimary -ValidateOnly } 'missing lib/arm64-v8a/libdmusic_core'
    Write-Apk $universal @($armCore, $x64Core)
    foreach ($badUrl in @(
        "https://github.com/$repo/releases/download/v$version/../v0.5.5/$universal",
        "https://github.com/$repo/releases/download/v$version/evil/$universal",
        "https://github.com/$repo/releases/download/v$version/${universal}?x=1"
    )) {
        $badManifest = @{ version = $version; url = $badUrl; sha256 = (Entry $universal).sha256 }
        [IO.File]::WriteAllText($manifest, ($badManifest | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))
        Check "reject crafted URL $badUrl" { & $publish @common -ValidateOnly } 'does not match release tag'
    }
    $zeroPath = Join-Path $testDir $universal
    $zStream = [IO.File]::Open($zeroPath, [IO.FileMode]::Create)
    try {
        $zip = New-Object IO.Compression.ZipArchive($zStream, [IO.Compression.ZipArchiveMode]::Create)
        try {
            $e1 = $zip.CreateEntry($armCore); $s1 = $e1.Open(); try { $s1.WriteByte(1) } finally { $s1.Dispose() }
            $e2 = $zip.CreateEntry($x64Core); $s2 = $e2.Open(); $s2.Dispose()
        } finally { $zip.Dispose() }
    } finally { $zStream.Dispose() }
    Write-Manifest $universal @{}
    Check 'zero-byte core rejected' { & $publish @common -ValidateOnly } 'empty or duplicate'
    Write-Output "$script:passed offline packaging checks passed."
} finally {
    Pop-Location
    Remove-Item -LiteralPath $testDir -Recurse -Force
}
