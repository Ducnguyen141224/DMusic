param(
    [string]$Repo = 'Ducnguyen141224/DMusic',
    [string]$Notes = ''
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
if (Test-Path -LiteralPath $androidManifestPath) {
    $androidManifest = Get-Content $androidManifestPath -Raw | ConvertFrom-Json
    $apkNames = New-Object System.Collections.Generic.HashSet[string]
    if ($androidManifest.url) {
        [void]$apkNames.Add([System.IO.Path]::GetFileName(([Uri]$androidManifest.url).AbsolutePath))
    }
    if ($androidManifest.PSObject.Properties['artifacts'] -and $androidManifest.artifacts) {
        foreach ($prop in $androidManifest.artifacts.PSObject.Properties) {
            if ($prop.Value.url) {
                [void]$apkNames.Add([System.IO.Path]::GetFileName(([Uri]$prop.Value.url).AbsolutePath))
            }
        }
    }
    foreach ($name in $apkNames) {
        $assets += (Join-Path 'releases\android' $name)
    }
} else {
    $assets += "releases\android\DMusic_${version}_arm64-v8a.apk"
}
foreach ($asset in $assets) {
    if (-not (Test-Path -LiteralPath $asset)) {
        throw "Missing release asset: $asset"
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
