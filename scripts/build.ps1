# 数统 V3.0 构建脚本（GNU host 工具链 + MinGW gcc）
$ErrorActionPreference = "Stop"
$env:PATH = "D:\qt\Tools\mingw1310_64\bin;C:\Users\ASUS\.cargo\bin;" + $env:PATH
Set-Location (Split-Path -Parent $PSScriptRoot)
cargo +stable-x86_64-pc-windows-gnu build --release @args
