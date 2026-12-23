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

Add-Type -AssemblyName System.IO.Compression.FileSystem
function Get-ApkAbis([string]$ApkPath) {
    $zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ApkPath).Path)
    try {
        return @($zip.Entries | Where-Object { $_.FullName -match '^lib/([^/]+)/.*\.so$' } | ForEach-Object { $Matches[1] } | Sort-Object -Unique)
    } finally {
        $zip.Dispose()
    }
}
function Assert-ApkAbis([string]$ApkPath, [string[]]$ExpectedAbis, [switch]$Exact) {
    $actual = Get-ApkAbis $ApkPath
    foreach ($abi in $ExpectedAbis) {
        if ($actual -notcontains $abi) {
            throw "APK ABI check failed for '${ApkPath}': missing '$abi' (found: $($actual -join ', '))."
        }
    }
    if ($Exact -and $actual.Count -ne $ExpectedAbis.Count) {
        throw "APK ABI check failed for '${ApkPath}': expected only '$($ExpectedAbis -join ', ')', found '$($actual -join ', ')'."
    }
}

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
if (-not $androidManifest.url.StartsWith($expectedUrlPrefix)) {
    throw "Android manifest URL does not match release tag ${tag}: $($androidManifest.url)"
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
if ($isUniversalPrimary -and -not $AllowSingleAbiPrimary) {
    Register-ApkEntry $primaryFileName $primaryHash @('arm64-v8a', 'x86_64')
} else {
    Register-ApkEntry $primaryFileName $primaryHash @()
}

if ($androidManifest.PSObject.Properties['artifacts'] -and $androidManifest.artifacts) {
    $seenArtifactAbis = @{}
    foreach ($prop in $androidManifest.artifacts.PSObject.Properties) {
        $abi = [string]$prop.Name
        if ($seenArtifactAbis.ContainsKey($abi)) {
            throw "Duplicate artifact ABI entry '$abi' in Android manifest."
        }
        $seenArtifactAbis[$abi] = $true
        if (-not $prop.Value.url -or -not $prop.Value.url.StartsWith($expectedUrlPrefix)) {
            throw "Android artifact URL for '$abi' does not match release tag ${tag}: $($prop.Value.url)"
        }
        $artifactHash = ([string]$prop.Value.sha256).ToLowerInvariant()
        if ($artifactHash -notmatch '^[0-9a-f]{64}$') {
            throw "Invalid SHA-256 for Android artifact '$abi': '$($prop.Value.sha256)'."
        }
        $name = [System.IO.Path]::GetFileName(([Uri]$prop.Value.url).AbsolutePath)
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
    Write-Output "VALIDATED $tag ($($expectedHashes.Count) APK(s), SHA-256 and ABI checks passed)."
    return
}

$ErrorActionPreference = 'Continue'
& gh repo view $Repo *> $null
$repoExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if (-not $repoExists) {
    Write-Output "Creating release-only public repo $Repo..."
    & gh repo create $Repo --public --description "Official compiled release artifacts for DMusic auto-updater" --confirm
    if ($LASTEXITCODE -ne 0) {
        & gh repo create $Repo --public --description "Official compiled release artifacts for DMusic auto-updater"
        if ($LASTEXITCODE -ne 0) { throw "Failed to create repo $Repo" }
    }
    $readme = "# DMusic Releases`n`nPublic release artifacts for DMusic Windows & Android auto-updates.`n"
    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($readme))
    & gh api --method PUT "repos/${Repo}/contents/README.md" -f message="init: add README for releases repository" -f content="$b64" *> $null
}

$ErrorActionPreference = 'Continue'
& gh release view $tag --repo $Repo *> $null
$releaseExists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if (-not $releaseExists) {
    & gh release create $tag --repo $Repo --title "DMusic $tag" --notes $Notes @assets
    if ($LASTEXITCODE -ne 0) { throw "Failed to create release $tag" }
} else {
    & gh release edit $tag --repo $Repo --title "DMusic $tag" --notes $Notes
    & gh release upload $tag --repo $Repo --clobber @assets
    if ($LASTEXITCODE -ne 0) { throw "Failed to upload release assets for $tag" }
}
Write-Output "Published release $tag to https://github.com/$Repo/releases/tag/$tag"
