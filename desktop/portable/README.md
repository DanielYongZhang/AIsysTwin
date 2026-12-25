# AIsysTwin 0.9 · Windows x64

Electron 外壳共用上层 `viewer.mjs`、`window.html` 和 C++17 读取器。通过「打开文件」选择 `.aistwin` 或 NWD；支持另存、CSV、总览和局部层。其他平台专用操作会提示不支持。仅加载本地打包页面，渲染进程无 Node 权限，不能指定文件路径或可执行程序。

## 构建与测试

独立仓库根目录包含 `package.json`（`three: 0.180.0`、`esbuild`）和 `desktop/`（含共享页面、模块、`convert.cpp`、`mesh.hpp`、`nwd.hpp` 及 `portable/`）。推荐 Node 22。根目录安装依赖后：

```sh
npm --prefix desktop/portable run build
npm --prefix desktop/portable test
```

两条命令均无需安装 Electron。测试用模拟 IPC 运行打包页面的启动代码，不覆盖 WebGL 或真实安装。Mac 有 `desktop/convert` 时也检查错误输入；Windows 需先生成 `desktop/portable/native/convert.exe`。

## 生成安装包

把 `desktop/portable/windows.yml` **复制到独立仓库**的 `.github/workflows/windows.yml`，在默认分支的 Actions 手动运行 `AIsysTwin Windows x64`。下载 `AIsysTwin-Windows-x64` 构件并解压运行 `*-Setup.exe`。工作流用 MSYS2 UCRT64 静态链接 zlib、打包 NSIS，不签名或发布。分发前请在 Windows 真机验证安装、WebGL、中文路径、另存重开和 NWD 层切换。

本机 Windows 构建可按工作流安装 MSYS2 依赖并从根目录执行其中的 `g++` 命令，然后在 `desktop/portable` 下执行 `npm install`、`npm test`、`npm run dist:win`；开发运行使用 `npm start`。

只打开可信文件。NWD 仅支持共享读取器覆盖的普通 448 lizlib 预览。为兼容中文路径，转换在临时目录中使用源文件副本，需预留原件加预览的空间，转换限时 5 分钟。切层校验 SHA-256，原件不会写回。`.aistwin` 为未加密的当前层快照（`AISTWIN1`、小端 32 位头长度、UTF-8 JSON 头、网格），项目上限 96 MiB，头上限 32 MiB。
