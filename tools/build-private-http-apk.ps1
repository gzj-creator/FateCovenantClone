param(
    [Parameter(Mandatory=$true)][string]$SourceApk,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [string]$ZipTool = 'C:/Program Files/NVIDIA Corporation/NVIDIA App/7z.exe'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$apkRoot = (Join-Path $root 'apk') + [IO.Path]::DirectorySeparatorChar
$sourcePath = (Resolve-Path -LiteralPath $SourceApk).Path
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
foreach ($path in @($sourcePath, $outputPath)) {
    if (!$path.StartsWith($apkRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Both APK paths must be inside apk/.' }
}
if (Test-Path -LiteralPath $outputPath) { throw 'Use a new output directory.' }

$baselineHash = '19394bcbf9e86eef4ef175d0cba516f9c328549dee2085ab141c3dadc7669855'
$baselineBytes = 4185681257
$signerHash = '994c7d946fc38c8d7fff2cb77be9847a73eb248920d57185f355ce7059729fc7'
$backupPath = Join-Path $apkRoot 'release/com.jzyx.ps.before-private-http-20261205.apk'
$sdkTools = 'C:/Users/gzj/AppData/Local/Android/Sdk/build-tools/36.0.0'
$signingDirectory = Join-Path $root 'personal-server/secrets/apk-signing.local-only.data'
$signaturePattern = '^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$'

function Assert-Baseline([string]$path) {
    if ((Get-Item -LiteralPath $path).Length -ne $baselineBytes -or
        (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine $baselineHash) { throw ('Unexpected APK baseline: {0}' -f $path) }
}

function Get-EntryHash($entry, $sha256) {
    $stream = $entry.Open()
    try { return [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
    finally { $stream.Dispose() }
}

foreach ($path in @($ZipTool, (Join-Path $sdkTools 'lib/d8.jar'), (Join-Path $signingDirectory 'test-signing.local-only.p12'),
        (Join-Path $signingDirectory 'test-signing-password.local-only.txt'))) {
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw ('Missing build prerequisite: {0}' -f $path) }
}
Assert-Baseline $sourcePath
if (!(Test-Path -LiteralPath $backupPath)) { [IO.File]::Copy($sourcePath, $backupPath, $false) }
if ($sourcePath -ine $backupPath) { Assert-Baseline $backupPath }

$inputPath = Join-Path $outputPath 'input'
$stagePath = Join-Path $outputPath 'staging'
$javaWork = Join-Path $outputPath 'java-work'
New-Item -ItemType Directory -Path $outputPath | Out-Null
New-Item -ItemType Directory -Path $inputPath | Out-Null
$source = [IO.Compression.ZipFile]::OpenRead($sourcePath)
$sha256 = [Security.Cryptography.SHA256]::Create()
try {
    $inputMembers = @($source.Entries.FullName | Where-Object {
        $_ -cmatch '^classes[2-7]?\.dex$|^assets/Android/script/lua/(32|64)_lua_(core|general|project)\.bundle$|^assets/(game_config\.json|jzyx_config\.json|quicksdk\.xml|update\.txt)$|^resources\.arsc$|^res/xml/network_security_config\.xml$'
    })
    if ($inputMembers.Count -ne 19) { throw 'Unexpected APK input member count.' }
    foreach ($name in $inputMembers) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($source.GetEntry($name), (Join-Path $inputPath ($name -replace '/', '--')))
    }
    & node (Join-Path $PSScriptRoot 'stage-private-apk-config.mjs') $inputPath $stagePath 'http://140.143.142.251:18880' 'http://140.143.142.251:18882' '140.143.142.251' '18881'
    if ($LASTEXITCODE -ne 0) { throw 'APK text or Lua staging failed.' }
    & node (Join-Path $PSScriptRoot 'patch-private-apk-java.mjs') $inputPath $stagePath $javaWork $sdkTools
    if ($LASTEXITCODE -ne 0) { throw 'APK DEX or compiled resource staging failed.' }

    $replacement = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    foreach ($name in $inputMembers) {
        $file = Join-Path $stagePath $name
        if (Test-Path -LiteralPath $file -PathType Leaf) { $replacement.Add($name, (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()) }
    }
    if ($replacement.Count -ne 15) { throw 'Unexpected staged replacement count.' }
    $signatures = @($source.Entries.FullName | Where-Object { $_ -match $signaturePattern })
    if (!$signatures.Count) { throw 'Missing source signature entries.' }
    $unsigned = Join-Path $outputPath 'com.jzyx.ps.unsigned.apk'
    [IO.File]::Copy($sourcePath, $unsigned, $false)
    & $ZipTool d -tzip -y $unsigned @signatures | Select-Object -Last 4
    if ($LASTEXITCODE -ne 0) { throw 'Removing old signatures from the staging copy failed.' }
    $repackMembers = @($replacement.Keys | Sort-Object)
    Push-Location -LiteralPath $stagePath
    try {
        & $ZipTool u -tzip -mx=0 -y $unsigned @repackMembers | Select-Object -Last 4
        if ($LASTEXITCODE -ne 0) { throw 'Repacking the updated APK failed.' }
    } finally { Pop-Location }

    & (Join-Path $PSScriptRoot 'sign-isolated-apk.ps1') -UnsignedApk $unsigned -OutputDirectory $outputPath -SigningDirectory $signingDirectory
    $verification = Get-Content -LiteralPath (Join-Path $outputPath 'signature-verification.txt')
    if (('Signer #1 certificate SHA-256 digest: ' + $signerHash) -cnotin $verification -or 'Number of signers: 1' -cnotin $verification) { throw 'APK signer mismatch.' }
    foreach ($scheme in @('v1 scheme (JAR signing)', 'v2 scheme (APK Signature Scheme v2)', 'v3 scheme (APK Signature Scheme v3)')) {
        if (('Verified using ' + $scheme + ': true') -cnotin $verification) { throw ('Missing verified signature: {0}' -f $scheme) }
    }
    $badging = Get-Content -LiteralPath (Join-Path $outputPath 'signed-badging.txt') -TotalCount 1
    if ($badging -notmatch "^package: name='com\.jzyx\.ps' versionCode='362155' versionName='1\.55\.090365'") { throw 'Unexpected APK identity.' }

    $signedPath = Join-Path $outputPath 'com.jzyx.ps.signed.apk'
    $signed = [IO.Compression.ZipFile]::OpenRead($signedPath)
    try {
        $index = [Collections.Generic.Dictionary[string,IO.Compression.ZipArchiveEntry]]::new([StringComparer]::Ordinal)
        foreach ($entry in $signed.Entries) {
            if ($entry.FullName -notmatch $signaturePattern) { $index.Add($entry.FullName, $entry) }
        }
        if ($index['resources.arsc'].CompressedLength -ne $index['resources.arsc'].Length) { throw 'resources.arsc must be stored, not compressed.' }
        $unchanged = 0
        foreach ($entry in $source.Entries) {
            if ($entry.FullName -match $signaturePattern) { continue }
            $name = $entry.FullName
            if (!$index.ContainsKey($name)) { throw ('Missing APK member: {0}' -f $name) }
            $expected = if ($replacement.ContainsKey($name)) { $replacement[$name] } else { $unchanged++; Get-EntryHash $entry $sha256 }
            if ((Get-EntryHash $index[$name] $sha256) -cne $expected) { throw ('Unexpected member bytes: {0}' -f $name) }
        }
        if ($index.Count -ne $unchanged + $replacement.Count) { throw 'Unexpected output APK members.' }
        [ordered]@{
            sourceSha256 = $baselineHash; backup = $backupPath; signerSha256 = $signerHash
            changedMembers = $repackMembers; unchangedMembers = $unchanged; installed = $false
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputPath 'private-http-verification.json') -Encoding UTF8
        ('Verified {0} staged and {1} unchanged APK payloads.' -f $replacement.Count, $unchanged)
    } finally { $signed.Dispose() }
} finally { $sha256.Dispose(); $source.Dispose() }
