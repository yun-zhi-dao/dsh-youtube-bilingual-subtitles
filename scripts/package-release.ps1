[CmdletBinding()]
param(
    [string] $OutputDirectory = (Join-Path $PSScriptRoot '..\artifacts')
)

$ErrorActionPreference = 'Stop'
$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$outputRoot = [System.IO.Path]::GetFullPath($OutputDirectory)

[void](New-Item -ItemType Directory -Force -Path $outputRoot)

Push-Location -LiteralPath $projectRoot
try {
    & corepack pnpm run check
    if ($LASTEXITCODE -ne 0) { throw 'Project checks failed.' }

    & corepack pnpm pack --pack-destination $outputRoot
    if ($LASTEXITCODE -ne 0) { throw 'Plugin package creation failed.' }

    $extensionZip = Join-Path $outputRoot 'dsh-youtube-bilingual-subtitles-chrome-0.1.0-alpha.1.zip'
    if (Test-Path -LiteralPath $extensionZip) { Remove-Item -LiteralPath $extensionZip -Force }
    Compress-Archive -Path (Join-Path $projectRoot 'extension\*') -DestinationPath $extensionZip -CompressionLevel Optimal

    $hashFile = Join-Path $outputRoot 'SHA256SUMS.txt'
    $lines = Get-ChildItem -LiteralPath $outputRoot -File |
        Where-Object { $_.Name -ne 'SHA256SUMS.txt' } |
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
