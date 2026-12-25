# 第三方组件

源码仓库不包含以下组件，由 `npm install` 下载。DMG 安装包包含它们，许可全文随组件放在应用的 `Contents/Resources` 内。

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| [Three.js](https://github.com/mrdoob/three.js) | 三维显示 | MIT |
| [fflate](https://github.com/101arrowz/fflate) | 读取 Office 文件 | MIT |
| [web-ifc](https://github.com/ThatOpen/engine_web-ifc) | 读取 IFC，未修改 | MPL-2.0，源码见其仓库 |
| [Node.js](https://nodejs.org) | 运行本机助手程序，未修改 | MIT 及其附带许可 |
| [GitHub Copilot CLI](https://github.com/github/copilot-cli) | AI 助手，未修改 | GitHub Copilot CLI License |
| [@microsoft/copilot-sdk](https://github.com/github/copilot-agent-runtime) | 连接 Copilot | MIT |
| koffi、lossless-json、vscode-jsonrpc、zod | SDK 的依赖 | 见各组件目录 |
| [esbuild](https://github.com/evanw/esbuild) | 仅构建时使用，不随应用分发 | MIT |

NWD 读取器参考了 [NwcIO 格式说明](https://ioextend.github.io/NwcIO/format-notes.html)（MIT，Copyright (c) 2026 mahach666）。
