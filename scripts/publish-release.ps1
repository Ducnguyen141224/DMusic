param(
    [string]$Repo = 'Ducnguyen141224/DMusic',
    [string]$Notes = '',
    [string]$ManifestPath = 'releases\android\android-latest.json',
    [string]$AndroidDir = 'releases\android',
    [string]$WindowsDir = 'releases\windows',
    [switch]$AllowSingleAbiPrimary,
    [switch]$ValidateOnly
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

. (Join-Path $PSScriptRoot 'apk-abi.ps1')

$version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
$tag = "v${version}"
if (-not $Notes) {
    $Notes = "DMusic v${version} - Windows & Android release."
}

$androidManifestPath = $ManifestPath
$assets = @(
    (Join-Path $WindowsDir "DMusic_${version}_x64-setup.exe"),
    (Join-Path $WindowsDir "DMusic_${version}_x64-setup.exe.sig"),
    (Join-Path $WindowsDir 'latest.json'),
    $androidManifestPath
)
if (-not (Test-Path -LiteralPath $androidManifestPath)) {
    throw "Missing Android manifest: $androidManifestPath. Run scripts/build-android.ps1 first."
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$androidManifest = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $androidManifestPath).Path, $utf8NoBom) | ConvertFrom-Json
if ($androidManifest.version -ne $version) {
    throw "Stale Android manifest: version is '$($androidManifest.version)', expected '$version'. Run scripts/build-android.ps1 first."
}
$expectedUrlPrefix = "https://github.com/${Repo}/releases/download/${tag}/"
$expectedHashes = @{}
$expectedAbiChecks = @()

function Register-ApkEntry([string]$FileName, [string]$Sha256, [string[]]$RequiredAbis, [switch]$ExactAbi) {
    if (-not $FileName) { throw "Invalid empty APK filename in Android manifest." }
    if ($expectedHashes.ContainsKey($FileName)) {
        if ($expectedHashes[$FileName] -ne $Sha256) {
            throw "Conflicting SHA-256 checksums for '$FileName' in Android manifest: '$($expectedHashes[$FileName])' vs '$Sha256'."
        }
    } else {
        $expectedHashes[$FileName] = $Sha256
    }
    $script:expectedAbiChecks += [pscustomobject]@{
        FileName = $FileName
        Abis     = $RequiredAbis
        Exact    = [bool]$ExactAbi
    }
}

if (-not $androidManifest.url) {
    throw "Android manifest is missing top-level 'url' required by legacy updaters."
}
$primaryPath = ([Uri]$androidManifest.url).AbsolutePath
$isUniversalPrimary = $primaryPath.EndsWith('_universal.apk')
if (-not $AllowSingleAbiPrimary -and -not $isUniversalPrimary) {
    throw "Refusing to publish non-universal primary Android APK ($primaryPath): legacy v0.5.5 x86_64 devices would download the wrong ABI. Build both targets without -SkipLegacyUniversal, or pass -AllowSingleAbiPrimary explicitly."
}
$primaryHash = ([string]$androidManifest.sha256).ToLowerInvariant()
if ($primaryHash -notmatch '^[0-9a-f]{64}$') {
    throw "Invalid primary SHA-256 in Android manifest: '$($androidManifest.sha256)'."
}
$primaryFileName = [System.IO.Path]::GetFileName($primaryPath)
if ($androidManifest.url -cne "${expectedUrlPrefix}${primaryFileName}") {
    throw "Android manifest URL does not match release tag ${tag}: $($androidManifest.url)"
}
if ($isUniversalPrimary) {
    if ($primaryFileName -cne "DMusic_${version}_universal.apk") { throw "Unexpected universal APK name '$primaryFileName'." }
    Register-ApkEntry $primaryFileName $primaryHash @('arm64-v8a', 'x86_64')
} else {
    # Explicit single-ABI opt-in never waives content validation.
    $namePattern = '^DMusic_' + [regex]::Escape($version) + '_(arm64-v8a|x86_64|armeabi-v7a|x86)\.apk$'
    if ($primaryFileName -cnotmatch $namePattern) { throw "Unrecognized split APK name '$primaryFileName'." }
    Register-ApkEntry $primaryFileName $primaryHash @($Matches[1]) -ExactAbi
}

if ($androidManifest.PSObject.Properties['artifacts'] -and $androidManifest.artifacts) {
    $seenArtifactAbis = @{}
    foreach ($prop in $androidManifest.artifacts.PSObject.Properties) {
        $abi = [string]$prop.Name
        if ($seenArtifactAbis.ContainsKey($abi)) {
            throw "Duplicate artifact ABI entry '$abi' in Android manifest."
        }
        $seenArtifactAbis[$abi] = $true
        if (-not $prop.Value.url) {
            throw "Android artifact URL for '$abi' does not match release tag ${tag}: $($prop.Value.url)"
        }
        $artifactHash = ([string]$prop.Value.sha256).ToLowerInvariant()
        if ($artifactHash -notmatch '^[0-9a-f]{64}$') {
            throw "Invalid SHA-256 for Android artifact '$abi': '$($prop.Value.sha256)'."
        }
        $name = [System.IO.Path]::GetFileName(([Uri]$prop.Value.url).AbsolutePath)
        if (@('arm64-v8a', 'x86_64', 'armeabi-v7a', 'x86') -cnotcontains $abi -or $name -cne "DMusic_${version}_${abi}.apk") {
            throw "Unexpected APK name or ABI for split '$abi': '$name'."
        }
        if ($prop.Value.url -cne "${expectedUrlPrefix}${name}") {
            throw "Android artifact URL for '$abi' does not match release tag ${tag}: $($prop.Value.url)"
        }
        Register-ApkEntry $name $artifactHash @($abi) -ExactAbi
    }
}
if ($expectedHashes.Count -eq 0) {
    throw "Android manifest contains no APK entries."
}
foreach ($name in $expectedHashes.Keys) {
    $assets += (Join-Path $AndroidDir $name)
}
foreach ($asset in $assets) {
    if (-not (Test-Path -LiteralPath $asset)) {
        throw "Missing release asset: $asset"
    }
}
# Validate Windows updater manifest (latest.json) against version, URL, .sig file, and EXE SHA-256.
$winExeName = "DMusic_${version}_x64-setup.exe"
$winExePath = Join-Path $WindowsDir $winExeName
$winSigPath = Join-Path $WindowsDir "${winExeName}.sig"
$winManifestPath = Join-Path $WindowsDir 'latest.json'
$winManifest = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $winManifestPath).Path, $utf8NoBom) | ConvertFrom-Json
if ($winManifest.version -ne $version) {
    throw "Stale Windows manifest: version is '$($winManifest.version)', expected '$version'. Run scripts/build-windows.ps1 first."
}
$winPlat = $winManifest.platforms.'windows-x86_64'
if (-not $winPlat) {
    throw "Windows manifest is missing platforms['windows-x86_64']."
}
$expectedWinUrl = "${expectedUrlPrefix}${winExeName}"
if ([string]$winPlat.url -cne $expectedWinUrl) {
    throw "Windows manifest URL mismatch: actual='$($winPlat.url)', expected='$expectedWinUrl'."
}
$actualWinSig = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $winSigPath).Path, $utf8NoBom).Trim()
if (-not $actualWinSig -or ([string]$winPlat.signature).Trim() -cne $actualWinSig) {
    throw "Windows manifest signature does not match ${winSigPath}. Rebuild Windows first."
}
$actualWinExeHash = (Get-FileHash -LiteralPath $winExePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($winPlat.PSObject.Properties['sha256'] -and $winPlat.sha256) {
    $manifestWinHash = ([string]$winPlat.sha256).ToLowerInvariant()
    if ($manifestWinHash -notmatch '^[0-9a-f]{64}$' -or $manifestWinHash -ne $actualWinExeHash) {
        throw "Windows EXE SHA-256 mismatch: actual=$actualWinExeHash manifest=$manifestWinHash. Rebuild Windows first."
    }
}
foreach ($entry in $expectedHashes.GetEnumerator()) {
    $apkPath = Join-Path $AndroidDir $entry.Key
    $actualHash = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $entry.Value) {
        throw "SHA-256 mismatch for ${apkPath}: actual=$actualHash manifest=$($entry.Value). Rebuild Android first."
    }
}
foreach ($check in $expectedAbiChecks) {
    if ($check.Abis.Count -gt 0) {
        $apkPath = Join-Path $AndroidDir $check.FileName
        if ($check.Exact) {
            Assert-ApkAbis $apkPath $check.Abis -Exact
        } else {
            Assert-ApkAbis $apkPath $check.Abis
        }
    }
}
if ($ValidateOnly) {
    Write-Output "VALIDATED $tag ($($expectedHashes.Count) APK(s) + Windows latest.json, SHA-256, signature and ABI checks passed)."
    return
}

# Pin release creation to current HEAD commit SHA and refuse tag/HEAD mismatch.
$headSha = (& git rev-parse HEAD 2>$null | Out-String).Trim()
if ($headSha -notmatch '^[0-9a-f]{40}$') {
    throw "Unable to determine current git HEAD commit SHA."
}
$existingTagSha = (& git rev-parse --verify --quiet "refs/tags/${tag}^{commit}" | Out-String).Trim()
if ($existingTagSha -and $existingTagSha -ne $headSha) {
    throw "Existing git tag $tag points to $existingTagSha, which does not match HEAD ($headSha)."
}

# Create only. Never edit release notes, replace old updater manifests, or
# overwrite an existing version's binaries. A concurrent create must fail.
Get-Command gh -ErrorAction Stop | Out-Null
$global:LASTEXITCODE = 1
$ErrorActionPreference = 'Continue'
& gh release view $tag --repo $Repo *> $null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if ($releaseExists) {
    throw "Release $tag already exists. Bump the version and rebuild instead of replacing published assets."
}
& gh release create $tag --repo $Repo --target $headSha --title "DMusic $tag" --notes $Notes @assets
if ($LASTEXITCODE -ne 0) {
    throw "Could not create release $tag. Existing releases are immutable; for an update, bump the version and rebuild. Check gh authentication and the target repo if the tag is new."
}
Write-Output "Published release $tag to https://github.com/$Repo/releases/tag/$tag"
