# 数统 V3.0 打包脚本：复制 exe + WebView2Loader.dll 到 release\数统V3\
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
$rel = Join-Path (Get-Location) "release\数统V3"
New-Item -ItemType Directory -Force -Path $rel | Out-Null
$exe = "target\release\shutong_v3.exe"
$dll = "target\release\WebView2Loader.dll"
if (-not (Test-Path $exe)) { throw "缺少 $exe，请先运行 scripts\build.ps1" }
Copy-Item $exe (Join-Path $rel "数统V3.exe") -Force
if (Test-Path $dll) { Copy-Item $dll (Join-Path $rel "WebView2Loader.dll") -Force }
else { Write-Warning "未找到 WebView2Loader.dll" }
$size = (Get-Item (Join-Path $rel "数统V3.exe")).Length
Write-Host ("数统V3.exe : {0:N1} MB" -f ($size / 1MB))
Get-FileHash (Join-Path $rel "数统V3.exe") -Algorithm SHA256 | Format-List
if ($size -gt 20MB) { Write-Warning "exe 超过 20MB 红线" }
Get-ChildItem $rel | Format-Table Name, Length
