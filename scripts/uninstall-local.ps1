[CmdletBinding()]
param(
    [string] $Profile = 'web',
    [string] $DshCommand = 'E:\deepseek\bin\dsh.cmd'
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $DshCommand -PathType Leaf)) { throw "找不到 dsh：$DshCommand" }
& $DshCommand plugin --profile $Profile remove dsh-youtube-bilingual-subtitles
if ($LASTEXITCODE -ne 0) { throw '卸载失败。' }
Write-Host "已从 DSH profile $Profile 移除插件；Chrome 扩展需在 chrome://extensions 中手动移除。"
