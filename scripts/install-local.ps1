[CmdletBinding()]
param(
    [string] $Profile = 'web',
    [string] $PackagePath = (Join-Path $PSScriptRoot '..'),
    [string] $DshCommand = 'E:\deepseek\bin\dsh.cmd'
)

$ErrorActionPreference = 'Stop'
$resolvedPackage = [System.IO.Path]::GetFullPath($PackagePath)

if (-not (Test-Path -LiteralPath $DshCommand -PathType Leaf)) {
    $found = Get-Command dsh -ErrorAction SilentlyContinue
    if ($null -eq $found) { throw '找不到 dsh。请先安装 DeepSeek Harness，或用 -DshCommand 指定 dsh.cmd。' }
    $DshCommand = $found.Source
}
if (-not (Test-Path -LiteralPath $resolvedPackage)) { throw "找不到插件包：$resolvedPackage" }

Write-Host '1/3 正在检查并构建插件…'
if (Test-Path -LiteralPath (Join-Path $resolvedPackage 'package.json')) {
    Push-Location -LiteralPath $resolvedPackage
    try {
        & corepack pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw '依赖安装失败。' }
        & corepack pnpm run check
        if ($LASTEXITCODE -ne 0) { throw '插件检查失败，未安装。' }
    }
    finally { Pop-Location }
}

Write-Host "2/3 正在安装到 DSH profile：$Profile"
& $DshCommand plugin --profile $Profile add $resolvedPackage
if ($LASTEXITCODE -ne 0) { throw 'DSH 插件安装失败。' }

Write-Host '3/3 正在验证组合配置…'
& $DshCommand --profile $Profile --dump-config | Select-String 'youtube-bilingual-subtitles'
if ($LASTEXITCODE -ne 0) { throw '插件已经安装，但配置验证失败。' }

$extensionPath = Join-Path ([System.IO.Path]::GetDirectoryName($resolvedPackage)) 'extension'
if (Test-Path -LiteralPath (Join-Path $resolvedPackage 'extension\manifest.json')) {
    $extensionPath = Join-Path $resolvedPackage 'extension'
}

Write-Host ''
Write-Host '安装完成。接下来：' -ForegroundColor Green
Write-Host '1. 启动：dsh web'
Write-Host '2. Chrome 打开 chrome://extensions，启用开发者模式。'
Write-Host "3. 点击“加载已解压的扩展程序”，选择：$extensionPath"
Write-Host '4. 打开扩展设置并点击“保存并测试连接”。'
