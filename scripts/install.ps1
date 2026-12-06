# dsh-session-holders 安装脚本
# 用法：
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Profile web
#   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Profile desktop -PluginPath F:\study\dsh-session-holders
param(
  [string]$Profile = "desktop",
  [string]$PluginPath = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = "Stop"

$home_ = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE ".dsh" }
$profileDir = Join-Path $home_ "profiles\$Profile"
if (-not (Test-Path $profileDir)) { throw "profile 不存在：$profileDir" }
if (-not (Test-Path (Join-Path $PluginPath "package.json"))) { throw "插件目录无效：$PluginPath" }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$pkg = Join-Path $profileDir "package.json"
$patch = Join-Path $profileDir "cordis.patch.yml"
Copy-Item $pkg "$pkg.bak-holders-$stamp" -Force
if (Test-Path $patch) { Copy-Item $patch "$patch.bak-holders-$stamp" -Force }

# 1) 目录链接（pnpm 的 node_modules 里放一个 junction，等价于 pnpm add link:）
$nm = Join-Path $profileDir "node_modules"
if (-not (Test-Path $nm)) { New-Item -ItemType Directory -Path $nm | Out-Null }
$link = Join-Path $nm "dsh-session-holders"
if (Test-Path $link) { Remove-Item $link -Force -Recurse }
cmd /c mklink /J "$link" "$PluginPath" | Out-Null
Write-Host "linked: $link -> $PluginPath"

# 2) package.json dependencies
$json = Get-Content $pkg -Raw | ConvertFrom-Json
if (-not $json.dependencies) { $json | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) }
$linkSpec = "link:" + ($PluginPath -replace '\\', '/')
$json.dependencies | Add-Member -NotePropertyName "dsh-session-holders" -NotePropertyValue $linkSpec -Force
$json | ConvertTo-Json -Depth 32 | Set-Content $pkg -Encoding utf8
Write-Host "dependency: dsh-session-holders -> $linkSpec"

# 3) cordis.patch.yml 挂载行
if (Test-Path $patch) {
  $text = Get-Content $patch -Raw
  if ($text -notmatch "id:\s*session-holders") {
    $block = "`n# [dsh-session-holders] multi-end PID session holders`n- insert:`n    - id: session-holders`n      name: 'dsh-session-holders'`n"
    Add-Content -Path $patch -Value $block -Encoding utf8
    Write-Host "patch: insert row appended"
  } else {
    Write-Host "patch: already mounted"
  }
}

Write-Host ""
Write-Host "完成。重启该 profile 的 DSH（或等 patchReload 热加载），刷新页面："
Write-Host "  设置 -> 多端 PID"