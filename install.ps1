<#
  NUAA 网关插件安装脚本（Windows / PowerShell）

  用法（在解压出来的插件目录里执行）：

    # 1) 带令牌安装：写入用户级环境变量并安装插件
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key "sk-你的令牌"

    # 2) 已经设置过 NUAA_GATEWAY_KEY，只安装
    powershell -ExecutionPolicy Bypass -File .\install.ps1

    # 3) 装到别的 profile（例如 web）
    powershell -ExecutionPolicy Bypass -File .\install.ps1 -Profile web

  装完必须重启 DSH；环境变量对已经启动的进程无效。
#>
param(
  [string]$Key,
  [string]$Profile = "desktop"
)

$ErrorActionPreference = "Stop"

if ($Key) {
  [Environment]::SetEnvironmentVariable("NUAA_GATEWAY_KEY", $Key, "User")
  $env:NUAA_GATEWAY_KEY = $Key
  Write-Host "[ok] 已写入用户环境变量 NUAA_GATEWAY_KEY（重启 DSH 后生效）"
} elseif (-not $env:NUAA_GATEWAY_KEY) {
  Write-Warning "[warn] 未提供 -Key，当前进程也没有 NUAA_GATEWAY_KEY：网关调用会返回 401。"
  Write-Warning "       可以稍后再执行：setx NUAA_GATEWAY_KEY ""sk-...""，然后重启 DSH。"
}

$pluginDir = $PSScriptRoot
if (-not (Test-Path (Join-Path $pluginDir 'cordis.patch.yml'))) {
  throw "当前目录不是插件目录：$pluginDir"
}

# ---------------------------------------------------------------------------
# EasyConnect：校外访问 token.nuaa.edu.cn 需要它把隧道拉起来。
# 插件本身能跑，但没有客户端时 nuaa_campus_connect / 输入框旁的胶囊只能提示。
# 包里带了安装器就顺手装；没带就只提示，不阻断插件安装。
# ---------------------------------------------------------------------------
$ecExe = "C:\Program Files (x86)\Sangfor\SSL\EasyConnect\EasyConnect.exe"
$ecVendor = Join-Path $pluginDir "vendor\EasyConnectInstaller.exe"

function Test-EasyConnect {
  if (Test-Path $ecExe) { return $true }
  $keys = @(
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  $found = Get-ItemProperty $keys -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'EasyConnect' }
  return [bool]$found
}

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (Test-EasyConnect) {
  Write-Host "[ok] 已检测到 EasyConnect"
} elseif (Test-Path $ecVendor) {
  Write-Host "[install] 未检测到 EasyConnect，开始安装随包附带的客户端"
  $admin = Test-Admin
  try {
    if ($admin) {
      Start-Process -FilePath $ecVendor -ArgumentList "/S" -Wait
    } else {
      Write-Host "[info] 安装客户端需要管理员权限，会弹出 UAC，请点「是」"
      Start-Process -FilePath $ecVendor -ArgumentList "/S" -Verb RunAs -Wait
    }
  } catch {
    Write-Warning "[warn] 静默安装未完成：$($_.Exception.Message)"
  }

  $deadline = (Get-Date).AddSeconds(60)
  while (-not (Test-EasyConnect) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }

  if (-not (Test-EasyConnect)) {
    Write-Warning "[warn] 静默安装没有生效，改为交互安装；请在向导里点完下一步。"
    try {
      if ($admin) { Start-Process -FilePath $ecVendor -Wait }
      else { Start-Process -FilePath $ecVendor -Verb RunAs -Wait }
    } catch {
      Write-Warning "[warn] 交互安装也失败了：$($_.Exception.Message)"
    }
  }

  if (Test-EasyConnect) {
    Write-Host "[ok] EasyConnect 安装完成"
  } else {
    Write-Warning "[warn] EasyConnect 仍未安装。插件照常可用，但校外无法自动拉起 VPN。"
    Write-Warning "       手动安装：https://v.nuaa.edu.cn"
  }
} else {
  Write-Warning "[warn] 未检测到 EasyConnect，包里也没有 vendor\EasyConnectInstaller.exe。"
  Write-Warning "       需要校外使用时，请手动安装：https://v.nuaa.edu.cn"
}

# ---------------------------------------------------------------------------
# 插件本体
# ---------------------------------------------------------------------------
Write-Host "[install] $pluginDir  ->  profile $Profile"
dsh plugin --profile $Profile add $pluginDir
if ($LASTEXITCODE -ne 0) { throw "dsh plugin add 失败，退出码 $LASTEXITCODE" }

Write-Host "[done] 安装完成。请重启 DSH，然后新建会话：模型选择器里应出现「NUAA 网关 / DeepSeek V4.1 Flash (NUAA)」。"
Write-Host "       输入框左下角会出现一个校园网状态灯：绿色=校内可达，黄/红时点一下即可拉起 EasyConnect。"
