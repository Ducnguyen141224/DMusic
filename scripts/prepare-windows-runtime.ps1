$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$metadataJson = & cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 --locked --filter-platform x86_64-pc-windows-gnullvm
if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the locked Windows runtime dependency.' }
$metadata = $metadataJson | ConvertFrom-Json
$webview = $metadata.packages | Where-Object name -EQ 'webview2-com-sys' | Select-Object -First 1
if (-not $webview) { throw 'webview2-com-sys is missing from Cargo metadata.' }
$source = Join-Path (Split-Path -Parent $webview.manifest_path) 'x64\WebView2Loader.dll'
$signature = Get-AuthenticodeSignature -LiteralPath $source
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation') { throw 'The WebView2 loader is not signed by Microsoft.' }
$destination = 'src-tauri\runtime\windows-x64'
New-Item -ItemType Directory -Force $destination | Out-Null
Copy-Item -LiteralPath $source -Destination (Join-Path $destination 'WebView2Loader.dll') -Force
Write-Output "Prepared Microsoft WebView2 loader from webview2-com-sys $($webview.version)."
