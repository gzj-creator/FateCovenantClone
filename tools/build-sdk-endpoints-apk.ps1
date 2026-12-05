param(
    [Parameter(Mandatory=$true)][string]$SourceApk,
    [Parameter(Mandatory=$true)][string]$BackupApk,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [string]$ZipTool = 'C:/Program Files/NVIDIA Corporation/NVIDIA App/7z.exe'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$apkRoot = (Join-Path $projectRoot 'apk') + [IO.Path]::DirectorySeparatorChar
$sourcePath = (Resolve-Path -LiteralPath $SourceApk).Path
$backupPath = [IO.Path]::GetFullPath($BackupApk)
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
foreach ($path in @($sourcePath, $backupPath, $outputPath)) {
    if (!$path.StartsWith($apkRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'APK paths must be inside apk/.' }
}
if ($sourcePath -ieq $backupPath -or (Test-Path -LiteralPath $outputPath)) { throw 'Use a separate backup and a new output directory.' }

$expectedBytes = 4185763141
$expectedHash = '1d1e8636bc3ed50020495364ff5f022c787564e1d0b931f4663f398effe88f7f'
$expectedSigner = '994c7d946fc38c8d7fff2cb77be9847a73eb248920d57185f355ce7059729fc7'
$signingDirectory = Join-Path $projectRoot 'personal-server/secrets/apk-signing.local-only.data'
$dexdump = 'C:/Users/gzj/AppData/Local/Android/Sdk/build-tools/36.0.0/dexdump.exe'
$dexName = 'classes6.dex'
$signaturePattern = '^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$'

function Assert-BaseApk([string]$path) {
    if ((Get-Item -LiteralPath $path).Length -ne $expectedBytes -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine $expectedHash) {
        throw ('Not the expected B16+B18 source or backup: {0}' -f $path)
    }
}

function Get-PayloadIndex($archive) {
    $index = [Collections.Generic.Dictionary[string,IO.Compression.ZipArchiveEntry]]::new([StringComparer]::Ordinal)
    foreach ($entry in $archive.Entries) {
        if ($entry.FullName -notmatch $signaturePattern) { $index.Add($entry.FullName, $entry) }
    }
    return ,$index
}

function Get-EntryHash($entry, $sha256) {
    $stream = $entry.Open()
    try { return [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose() }
}

foreach ($prerequisite in @($ZipTool, $dexdump, (Join-Path $signingDirectory 'test-signing.local-only.p12'), (Join-Path $signingDirectory 'test-signing-password.local-only.txt'))) {
    if (!(Test-Path -LiteralPath $prerequisite -PathType Leaf)) { throw ('Missing build prerequisite: {0}' -f $prerequisite) }
}

Assert-BaseApk $sourcePath
if (!(Test-Path -LiteralPath $backupPath)) { [IO.File]::Copy($sourcePath, $backupPath, $false) }
Assert-BaseApk $backupPath
New-Item -ItemType Directory -Path $outputPath | Out-Null
$originalDex = Join-Path $outputPath 'classes6.before.dex'
$patchedDex = Join-Path $outputPath $dexName
$unsignedApk = Join-Path $outputPath 'com.jzyx.ps.unsigned.apk'
$source = [IO.Compression.ZipFile]::OpenRead($sourcePath)
try {
    $sourceIndex = Get-PayloadIndex $source
    $signatures = @($source.Entries.FullName | Where-Object { $_ -match $signaturePattern })
    if (!$sourceIndex.ContainsKey($dexName) -or !$signatures.Count) { throw 'Expected source DEX and signatures.' }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($sourceIndex[$dexName], $originalDex)
    & node (Join-Path $PSScriptRoot 'patch-sdk-endpoints-dex.mjs') $originalDex $patchedDex
    if ($LASTEXITCODE -ne 0) { throw 'DEX endpoint patch failed.' }
    & $dexdump -c $patchedDex
    if ($LASTEXITCODE -ne 0) { throw 'Patched DEX checksum verification failed.' }
    $roots = @(& $dexdump -s $patchedDex | Select-String -Pattern '^\s*string\[02542[67]\]' | ForEach-Object { $_.Line.Trim() })
    if ($LASTEXITCODE -ne 0 -or $roots.Count -ne 2 -or
        $roots[0] -cne 'string[025426] - ''http://140.143.142.251:18880''' -or
        $roots[1] -cne 'string[025427] - ''http://140.143.142.251:18880/''') { throw 'Patched DEX root validation failed.' }

    [IO.File]::Copy($sourcePath, $unsignedApk, $false)
    & $ZipTool d -tzip -y $unsignedApk @signatures | Select-Object -Last 4
    if ($LASTEXITCODE -ne 0) { throw 'Removing old signatures from the staging copy failed.' }
    Push-Location -LiteralPath $outputPath
    try {
        & $ZipTool u -tzip -mx=5 -y $unsignedApk $dexName | Select-Object -Last 4
        if ($LASTEXITCODE -ne 0) { throw 'Repacking the updated DEX failed.' }
    } finally { Pop-Location }

    & (Join-Path $PSScriptRoot 'sign-isolated-apk.ps1') -UnsignedApk $unsignedApk -OutputDirectory $outputPath -SigningDirectory $signingDirectory
    $signedPath = Join-Path $outputPath 'com.jzyx.ps.signed.apk'
    $signerLine = 'Signer #1 certificate SHA-256 digest: ' + $expectedSigner
    if ($signerLine -notin (Get-Content -LiteralPath (Join-Path $outputPath 'signature-verification.txt'))) { throw 'The signing certificate does not match the installed baseline.' }

    $signed = [IO.Compression.ZipFile]::OpenRead($signedPath)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $signedIndex = Get-PayloadIndex $signed
        $dexHash = (Get-FileHash -LiteralPath $patchedDex -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($sourceIndex.Count -ne $signedIndex.Count) { throw 'Unexpected APK member count.' }
        foreach ($entry in $sourceIndex.GetEnumerator()) {
            if (!$signedIndex.ContainsKey($entry.Key)) { throw ('Missing member: {0}' -f $entry.Key) }
            $expected = if ($entry.Key -ceq $dexName) { $dexHash } else { Get-EntryHash $entry.Value $sha256 }
            if ((Get-EntryHash $signedIndex[$entry.Key] $sha256) -cne $expected) { throw ('Unexpected member payload: {0}' -f $entry.Key) }
        }
        [ordered]@{
            sourceSha256 = $expectedHash; backup = $backupPath; signerSha256 = $expectedSigner
            changedMember = $dexName; dexSha256 = $dexHash; unchangedMembers = $sourceIndex.Count - 1
            dexRoots = $roots; installed = $false
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputPath 'sdk-endpoints-verification.json') -Encoding UTF8
        ('Verified {0} unchanged payloads and the patched DEX.' -f ($sourceIndex.Count - 1))
    } finally { $sha256.Dispose(); $signed.Dispose() }
} finally { $source.Dispose() }
