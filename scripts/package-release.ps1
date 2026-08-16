[CmdletBinding()]
param(
    [string] $OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts')
)

$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$outputRoot = [System.IO.Path]::GetFullPath($OutputDirectory)
$packageManifest = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $packageManifest.version
$pluginArchive = Join-Path $outputRoot "$($packageManifest.name)-$version.tgz"
$extensionZip = Join-Path $outputRoot "$($packageManifest.name)-chrome-$version.zip"

[void](New-Item -ItemType Directory -Force -Path $outputRoot)

Push-Location -LiteralPath $projectRoot
try {
    & corepack pnpm run check
    if ($LASTEXITCODE -ne 0) { throw 'Project checks failed.' }

    & corepack pnpm pack --pack-destination $outputRoot
    if ($LASTEXITCODE -ne 0) { throw 'Plugin package creation failed.' }
    if (-not (Test-Path -LiteralPath $pluginArchive -PathType Leaf)) { throw "Plugin archive was not created: $pluginArchive" }

    if (Test-Path -LiteralPath $extensionZip) { Remove-Item -LiteralPath $extensionZip -Force }
    Compress-Archive -Path (Join-Path $projectRoot 'extension\*') -DestinationPath $extensionZip -CompressionLevel Optimal

    $hashFile = Join-Path $outputRoot 'SHA256SUMS.txt'
    $lines = Get-Item -LiteralPath $pluginArchive, $extensionZip |
        Sort-Object Name |
        ForEach-Object {
            $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $_.FullName).Hash.ToLowerInvariant()
            "$hash  $($_.Name)"
        }
    [System.IO.File]::WriteAllLines($hashFile, $lines, [System.Text.UTF8Encoding]::new($false))
    Write-Host "Release artifacts are ready in $outputRoot"
}
finally {
    Pop-Location
}
