# vendor/

这个目录放第三方原样文件（不在插件核心逻辑里引用）。

## 现状

- 当前源码目录里实际存在 `EasyConnectInstaller.exe`（深信服官方安装包，约 26 MB，Windows x64）。
- `install.ps1` 只有在检测不到本机 EasyConnect 且这里存在安装器时才会使用它；安装失败不会阻断插件安装。
- `scripts/build.mjs` 构建时会先“抢救”`dist/.../vendor` 里除 README 以外的文件、清空重铺，再放回，因此构建不会丢掉安装器。
- 安装器是第三方二进制，分发前请确认来源与许可；不需要随包分发时可以删除 `vendor/EasyConnectInstaller.exe` 并同步移除 `package.json` 的 `files` 中 `vendor` 项。

## 怎么补上

从 `https://v.nuaa.edu.cn` 下载官方安装器，重命名为 `EasyConnectInstaller.exe` 放进本目录；再运行安装脚本或重新构建。
