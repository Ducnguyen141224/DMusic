param(
    [string]$Repo = 'Ducnguyen141224/DMusic',
    [string]$Notes = '',
    [switch]$AllowSingleAbiPrimary
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$version = (Get-Content 'src-tauri\tauri.conf.json' -Raw | ConvertFrom-Json).version
$tag = "v${version}"
if (-not $Notes) {
    $Notes = "DMusic v${version} — Bản cài Windows và Android."
}

$androidManifestPath = 'releases\android\android-latest.json'
$assets = @(
    "releases\windows\DMusic_${version}_x64-setup.exe",
    "releases\windows\DMusic_${version}_x64-setup.exe.sig",
    "releases\windows\latest.json",
    $androidManifestPath
)
if (-not (Test-Path -LiteralPath $androidManifestPath)) {
    throw "Missing Android manifest: $androidManifestPath. Run scripts/build-android.ps1 first."
}
$androidManifest = Get-Content $androidManifestPath -Raw | ConvertFrom-Json
if ($androidManifest.version -ne $version) {
    throw "Stale Android manifest: version is '$($androidManifest.version)', expected '$version'. Run scripts/build-android.ps1 first."
}
$expectedUrlPrefix = "https://github.com/${Repo}/releases/download/${tag}/"
$expectedHashes = @{}
if (-not $androidManifest.url) {
    throw "Android manifest is missing top-level 'url' required by legacy updaters."
}
if (-not $androidManifest.url.StartsWith($expectedUrlPrefix)) {
    throw "Android manifest URL does not match release tag ${tag}: $($androidManifest.url)"
}
$primaryPath = ([Uri]$androidManifest.url).AbsolutePath
if (-not $AllowSingleAbiPrimary -and -not $primaryPath.EndsWith('_universal.apk')) {
    throw "Refusing to publish non-universal primary Android APK ($primaryPath): legacy v0.5.5 x86_64 devices would download the wrong ABI. Build both targets without -SkipLegacyUniversal, or pass -AllowSingleAbiPrimary explicitly."
}
$primaryHash = ([string]$androidManifest.sha256).ToLowerInvariant()
if ($primaryHash -notmatch '^[0-9a-f]{64}$') {
    throw "Invalid primary SHA-256 in Android manifest: '$($androidManifest.sha256)'."
}
$expectedHashes[[System.IO.Path]::GetFileName($primaryPath)] = $primaryHash
if ($androidManifest.PSObject.Properties['artifacts'] -and $androidManifest.artifacts) {
    foreach ($prop in $androidManifest.artifacts.PSObject.Properties) {
        if (-not $prop.Value.url -or -not $prop.Value.url.StartsWith($expectedUrlPrefix)) {
            throw "Android artifact URL for '$($prop.Name)' does not match release tag ${tag}: $($prop.Value.url)"
        }
        $artifactHash = ([string]$prop.Value.sha256).ToLowerInvariant()
        if ($artifactHash -notmatch '^[0-9a-f]{64}$') {
            throw "Invalid SHA-256 for Android artifact '$($prop.Name)': '$($prop.Value.sha256)'."
        }
        $name = [System.IO.Path]::GetFileName(([Uri]$prop.Value.url).AbsolutePath)
        $expectedHashes[$name] = $artifactHash
    }
}
if ($expectedHashes.Count -eq 0) {
    throw "Android manifest contains no APK entries."
}
foreach ($name in $expectedHashes.Keys) {
    $assets += (Join-Path 'releases\android' $name)
}
foreach ($asset in $assets) {
    if (-not (Test-Path -LiteralPath $asset)) {
        throw "Missing release asset: $asset"
    }
}
foreach ($entry in $expectedHashes.GetEnumerator()) {
    $apkPath = Join-Path 'releases\android' $entry.Key
    $actualHash = (Get-FileHash -LiteralPath $apkPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $entry.Value) {
        throw "SHA-256 mismatch for ${apkPath}: actual=$actualHash manifest=$($entry.Value). Rebuild Android first."
    }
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
