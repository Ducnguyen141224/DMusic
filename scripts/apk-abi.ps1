# Shared by build, publish and the synthetic APK test. Android ZIP entry names
# are case-sensitive, even when the release host uses Windows.
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Assert-ApkAbis([string]$ApkPath, [string[]]$ExpectedAbis, [switch]$Exact) {
    if (-not $ExpectedAbis) { throw "No expected ABI specified for '$ApkPath'." }
    $zip = [System.IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ApkPath).Path)
    try {
        $allAbis = @()
        $coreAbis = @()
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -cmatch '^lib/([^/]+)/[^/]+\.so$') {
                $abi = $Matches[1]
                if ($allAbis -cnotcontains $abi) { $allAbis += $abi }
                if ($entry.FullName -ceq "lib/$abi/libdmusic_core.so") {
                    if ($entry.Length -eq 0 -or $coreAbis -ccontains $abi) {
                        throw "APK '$ApkPath' has an empty or duplicate DMusic core for '$abi'."
                    }
                    $coreAbis += $abi
                }
            }
        }
        foreach ($abi in (@($ExpectedAbis) + @($allAbis))) {
            if ($coreAbis -cnotcontains $abi) {
                throw "APK '$ApkPath' is missing lib/$abi/libdmusic_core.so."
            }
        }
        if ($Exact) {
            foreach ($abi in $coreAbis) {
                if ($ExpectedAbis -cnotcontains $abi) {
                    throw "APK '$ApkPath' contains unexpected ABI '$abi'."
                }
            }
        }
    } finally {
        $zip.Dispose()
    }
}

function Assert-UniversalTargets([string[]]$Abis) {
    if ($Abis -cnotcontains 'arm64-v8a' -or $Abis -cnotcontains 'x86_64') {
        throw 'A universal APK must include both arm64-v8a and x86_64 for legacy updaters.'
    }
}
