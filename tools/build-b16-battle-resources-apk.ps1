[CmdletBinding(DefaultParameterSetName='Build')]
param(
    [Parameter(Mandatory=$true)][string]$SourceApk,
    [Parameter(Mandatory=$true,ParameterSetName='Build')][string]$BackupApk,
    [Parameter(Mandatory=$true,ParameterSetName='Build')][string]$OutputDirectory,
    [Parameter(Mandatory=$true,ParameterSetName='Verify')][switch]$VerifyOnly,
    [Parameter(ParameterSetName='Verify')][string]$CompareToApk,
    [switch]$BattleOnly,
    [Parameter(ParameterSetName='Build')][string]$ZipTool = 'C:/Program Files/NVIDIA Corporation/NVIDIA App/7z.exe'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$baseSize = 4185759009
$baseHash = '3caa14ca150f8259f5e83d263e6a0a43f9b94df7eb9e3d3f58e0fdc494970d95'
$baseManifestHash = '8dd2a59325e139f333f6bdf3a8cc0e289368fdc5d54281b45d5e4a58e0ec42f1'
$manifestName = 'assets/update.txt'
$signaturePattern = '^META-INF/([^/]+\.(SF|RSA|DSA|EC)|MANIFEST\.MF)$'
$targets = @(
    @{ Name = 'Android/sub_first/effects/heros/new_kuixinjianshi_skill_common.bundle'; Bytes = 9232; Sha256 = '565aa042d236301f2a2ab812bb4f231883d19d70f2dee7454b9fcf7948b42d47' }
    @{ Name = 'Android/sub_first/effects/heros/shenbing_fazhang_scommon.bundle'; Bytes = 9469; Sha256 = 'cf0d726745a5a14e67fcd028001df2cbd0ecb7713e4ccef88ccfcd6cc754e9b6' }
)
if (!$BattleOnly) {
    $targets += @(
        @{ Name = 'Android/commonres/external/coffeeuiparticle_scommon.bundle'; Bytes = 3393; Sha256 = '62be1982d3b075b9607c5b7a5c5bfc551c15d345caca574b39de0c2b4e8e9d03' }
        @{ Name = 'Android/effects/ui/missionworldform_common.bundle'; Bytes = 11802; Sha256 = '3f0e8dd2e36f14514b20959dc35fcfdceab975edb732aa079587df7d0a85fe11' }
        @{ Name = 'Android/uires/bg_sanxiao_hd_zjm.bundle'; Bytes = 503071; Sha256 = '763a49d390fbabf11bc24282589955c4b0b08931bdd9e22d2d62c1a899db8f90' }
        @{ Name = 'Android/uires/bg_ylty_dhsd.bundle'; Bytes = 237551; Sha256 = 'd7b4ac80443b930c3761a21ebb3588d686f9d718ef3cbefe3d92e16f47450bdd' }
        @{ Name = 'Android/uires/dk_ylty_dhsd_bjg.bundle'; Bytes = 115278; Sha256 = '5226bb11d456617d2038dc752ebe3066d5f0be59647399b94f5028872871108f' }
        @{ Name = 'Android/uires/dk_ylty_dhsd_bt.bundle'; Bytes = 11703; Sha256 = '150eeca0fce0ad32600f5dcb1907a5ea44c6c7530d60e279120d0029fb194841' }
        @{ Name = 'Android/uires/icon_ylty_dhsd_npc.bundle'; Bytes = 82201; Sha256 = 'f77ae9a68f17210af94cf2def7a9fa4c37b9ab00ac9bfb09c0ee19aafe5e41ca' }
        @{ Name = 'Android/uires/picn_sc_susu.bundle'; Bytes = 50291; Sha256 = 'e5713b7a71a89457012cb2fd39b02a9042f1ce44b7dc0525895398a4eb1c088e' }
        @{ Name = 'Android/uires/pic_sc_susu01.bundle'; Bytes = 293189; Sha256 = '1d5b9bacd0d75799bf7c2d0d2e583d4eda10b17a970a3013aa7502953811b71d' }
        @{ Name = 'Android/uires/pic_sc_susu02.bundle'; Bytes = 240085; Sha256 = 'd183b0d611896e0b0a777bd483a432ad8e2d3775fb4c8feaa5ab9c6b1d16d8bd' }
        @{ Name = 'Android/uires/pic_sc_tutu02.bundle'; Bytes = 188172; Sha256 = 'd3fae87a2d115797655bc4d4cc42f9b0a10ac632313259c4d9a1e532c8d4ac6c' }
        @{ Name = 'Android/uires/zz_sanxiao_qmjj_disanming.bundle'; Bytes = 10859; Sha256 = 'c1cb4ec223ddf91927b5bd28bcb97e13cb50c81cd6441011d65628250419beeb' }
    )
}
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$sha256 = [Security.Cryptography.SHA256]::Create()
$md5 = [Security.Cryptography.MD5]::Create()

function Get-Digest($algorithm, $inputBytes) {
    return [BitConverter]::ToString($algorithm.ComputeHash($inputBytes)).Replace('-', '').ToLowerInvariant()
}

function Get-EntryBytes($archive, [string]$name) {
    $matching = @($archive.Entries | Where-Object FullName -CEQ $name)
    if ($matching.Count -ne 1) { throw "Expected exactly one archive member: $name" }
    $stream = $matching[0].Open()
    $memory = [IO.MemoryStream]::new()
    try {
        $stream.CopyTo($memory)
        return ,$memory.ToArray()
    } finally { $stream.Dispose(); $memory.Dispose() }
}

function Get-ManifestData([string]$path) {
    $archive = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        $content = $utf8.GetString((Get-EntryBytes $archive $manifestName))
        $manifestRows = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
        foreach ($line in ($content -split '\r?\n')) {
            $fields = $line.Trim().Split('|')
            if ($fields[0].StartsWith('Android/', [StringComparison]::Ordinal)) {
                if ($fields.Count -ne 4) { throw "Invalid Android manifest row: $line" }
                $manifestRows.Add($fields[0], $line)
            }
        }
        $bundles = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
        $missing = @(foreach ($entry in $archive.Entries) {
            if ($entry.FullName -clike 'assets/Android/*.bundle') {
                $name = $entry.FullName.Substring('assets/'.Length)
                if (!$bundles.Add($name)) { throw "Duplicate packaged bundle: $name" }
                if (!$manifestRows.ContainsKey($name)) { $name }
            }
        })
        $rows = foreach ($target in $targets) {
            $bytes = Get-EntryBytes $archive ('assets/' + $target.Name)
            if ($bytes.Length -ne $target.Bytes -or (Get-Digest $sha256 $bytes) -cne $target.Sha256) {
                throw "Unexpected bundle data: $($target.Name)"
            }
            $expected = "$($target.Name)|$($target.Bytes)|$(Get-Digest $md5 $bytes)|OTHER"
            $found = $null
            $null = $manifestRows.TryGetValue($target.Name, [ref]$found)
            [pscustomobject]@{ expected = $expected; found = $found; name = $target.Name }
        }
        return [pscustomobject]@{ content = $content; rows = $rows; missing = $missing; bundleCount = $bundles.Count }
    } finally { $archive.Dispose() }
}

function Assert-PatchedManifest($data) {
    if (!$BattleOnly -and $data.missing.Count) {
        throw "Unlisted packaged bundles ($($data.missing.Count)): $($data.missing -join ', ')"
    }
    $invalid = @($data.rows | Where-Object { $_.found -cne $_.expected })
    if ($invalid.Count) { throw "Missing, duplicate or incorrect manifest entry: $($invalid.name -join ', ')" }
    $suffix = ($data.rows.expected -join "`r`n") + "`r`n"
    if (!$data.content.EndsWith($suffix, [StringComparison]::Ordinal)) { throw 'Unexpected manifest suffix.' }
    $prefix = $data.content.Substring(0, $data.content.Length - $suffix.Length)
    if ((Get-Digest $sha256 ($utf8.GetBytes($prefix))) -cne $baseManifestHash) { throw 'Unrelated manifest bytes changed.' }
}

function Get-PayloadIndex($archive) {
    $index = [Collections.Generic.Dictionary[string,IO.Compression.ZipArchiveEntry]]::new([StringComparer]::Ordinal)
    foreach ($entry in $archive.Entries) {
        if ($entry.FullName -cne $manifestName -and $entry.FullName -notmatch $signaturePattern) {
            $index.Add($entry.FullName, $entry)
        }
    }
    return ,$index
}

function Assert-UnchangedPayloads([string]$reference, [string]$candidate) {
    $original = [IO.Compression.ZipFile]::OpenRead($reference)
    try {
        $patched = [IO.Compression.ZipFile]::OpenRead($candidate)
        try {
            $originalIndex = Get-PayloadIndex $original
            $patchedIndex = Get-PayloadIndex $patched
            if ($originalIndex.Count -ne $patchedIndex.Count) { throw 'Unexpected APK member count.' }
            foreach ($item in $originalIndex.GetEnumerator()) {
                if (!$patchedIndex.ContainsKey($item.Key)) { throw "Missing member: $($item.Key)" }
                $expected = $item.Value
                $observed = $patchedIndex[$item.Key]
                if ($expected.Length -ne $observed.Length -or $expected.CompressedLength -ne $observed.CompressedLength) {
                    throw "Changed member size: $($item.Key)"
                }
                $expectedStream = $expected.Open()
                try { $expectedHash = Get-Digest $sha256 $expectedStream } finally { $expectedStream.Dispose() }
                $observedStream = $observed.Open()
                try { $observedHash = Get-Digest $sha256 $observedStream } finally { $observedStream.Dispose() }
                if ($expectedHash -cne $observedHash) { throw "Changed member bytes: $($item.Key)" }
            }
            return $originalIndex.Count
        } finally { $patched.Dispose() }
    } finally { $original.Dispose() }
}

function Assert-V11([string]$path) {
    if ((Get-Item -LiteralPath $path).Length -ne $baseSize -or (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine $baseHash) {
        throw "Expected original v11 bytes: $path"
    }
}

try {
    $source = (Resolve-Path -LiteralPath $SourceApk).Path
    $data = Get-ManifestData $source
    if ($VerifyOnly) {
        Assert-PatchedManifest $data
        $verified = $null
        if ($CompareToApk) {
            $reference = (Resolve-Path -LiteralPath $CompareToApk).Path
            Assert-V11 $reference
            $verified = Assert-UnchangedPayloads $reference $source
        }
        [ordered]@{
            apk = $source; unchangedMembers = $verified; entries = $data.rows.expected
            packagedAndroidBundles = $data.bundleCount; unlistedPackagedBundles = $data.missing
        } | ConvertTo-Json
        return
    }

    $backup = (Resolve-Path -LiteralPath $BackupApk).Path
    if ($source -ieq $backup) { throw 'Use an independent backup.' }
    Assert-V11 $source
    Assert-V11 $backup
    if ((Get-Digest $sha256 ($utf8.GetBytes($data.content))) -cne $baseManifestHash -or
        @($data.rows | Where-Object { $null -ne $_.found }).Count -ne 0 -or !$data.content.EndsWith("`r`n")) {
        throw 'Unexpected base manifest.'
    }
    if (!$BattleOnly -and $data.missing.Count -ne $targets.Count) { throw 'Unexpected scope of packaged bundle omissions.' }
    if (!(Test-Path -LiteralPath $ZipTool -PathType Leaf)) { throw 'An existing 7-Zip executable is required.' }
    $output = [IO.Path]::GetFullPath($OutputDirectory)
    $apkDirectory = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../apk')) + [IO.Path]::DirectorySeparatorChar
    if (!$output.StartsWith($apkDirectory, [StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $output)) {
        throw 'Use a new output directory under apk/.'
    }
    $stage = Join-Path $output 'staging'
    $manifestPath = Join-Path $stage $manifestName
    New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($manifestPath)) | Out-Null
    [IO.File]::WriteAllText($manifestPath, $data.content + ($data.rows.expected -join "`r`n") + "`r`n", $utf8)
    $buildId = if ($BattleOnly) { 'b16' } else { 'b16-b18' }
    $unsigned = Join-Path $output "com.jzyx.ps.v11-$buildId.unsigned.apk"
    Copy-Item -LiteralPath $source -Destination $unsigned
    $archive = [IO.Compression.ZipFile]::OpenRead($source)
    try { $signatures = @($archive.Entries.FullName | Where-Object { $_ -match $signaturePattern }) }
    finally { $archive.Dispose() }
    if (!$signatures.Count) { throw 'Expected the original signing entries.' }
    & $ZipTool d -tzip -y $unsigned @signatures | Select-Object -Last 5
    if ($LASTEXITCODE -ne 0) { throw 'Failed to remove previous signing entries from derivative.' }
    Push-Location $stage
    try {
        & $ZipTool u -tzip -mx=0 -y $unsigned $manifestName | Select-Object -Last 5
        if ($LASTEXITCODE -ne 0) { throw 'Failed to update assets/update.txt.' }
    } finally { Pop-Location }
    $patchedData = Get-ManifestData $unsigned
    Assert-PatchedManifest $patchedData
    $verified = Assert-UnchangedPayloads $source $unsigned
    [ordered]@{
        source = $source; backup = $backup; sourceSha256 = $baseHash
        apk = $unsigned; changedMember = $manifestName; unchangedMembers = $verified
        entries = $data.rows.expected; packagedAndroidBundles = $patchedData.bundleCount
        unlistedPackagedBundles = $patchedData.missing; signed = $false; accepted = $false
    } | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath (Join-Path $output "$buildId-build.json")
    $unsigned
} finally { $sha256.Dispose(); $md5.Dispose() }
