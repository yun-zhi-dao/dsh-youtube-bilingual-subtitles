[CmdletBinding()]
param(
    [string] $Profile = 'web',
    [string] $DshCommand = 'dsh'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $DshCommand -PathType Leaf)) {
    $found = Get-Command $DshCommand -ErrorAction SilentlyContinue
    if ($null -eq $found) { throw '找不到 dsh。请先安装 DeepSeek Harness，或用 -DshCommand 指定 dsh.cmd。' }
    $DshCommand = $found.Source
}
& $DshCommand plugin --profile $Profile remove dsh-youtube-bilingual-subtitles
if ($LASTEXITCODE -ne 0) { throw '卸载失败。' }
Write-Host "已从 DSH profile $Profile 移除插件；Chrome 扩展需在 chrome://extensions 中手动移除。"
