# AIsysTwin

**用自然语言开发工业数字孪生的 macOS 桌面工具。** 打开自己的 NWD、IFC 模型，或者用平面图、照片、一段文字生成模型，然后直接告诉 AI 要做什么，成果可发布成网页。

*AI-native desktop tool for building industrial digital twins on macOS. Open NWD/IFC models or generate one from drawings, photos or text, then build monitoring apps in plain language and publish them as web pages. The interface and documentation are in Chinese.*

![应用与模型联动](docs/images/app.jpg)

## 能做什么

- **打开模型**：本机只读解析 NWD（Navisworks 448 格式）和 IFC，可搜索构件和属性，模型文件不上传。
- **没有模型也能开始**：从平面图、PDF、效果图或文字描述生成可编辑的概念模型。
- **设备与数据**：传感器、充电桩、闸口、地磅等 16 类设备，支持模拟数据、HTTP 轮询和 WebSocket。
- **应用开发**：AI 编写监控页面，菜单、设备列表与三维模型双向联动，并自动检查每个按钮。
- **随处可改**：模型元素、设备、图标、页面文字和布局都能直接修改，可撤销。
- **项目文件夹**：预览图片、PDF、Office、表格和视频，拖给 AI，或让 AI 自己查找。
- **发布与导出**：单个 HTML、带登录的网站、IFC、GLB；NWD、RVT 需用 Autodesk 软件完成最后一步。

| 让 AI 从文件夹找图建模 | 预览图纸并选页 |
| --- | --- |
| ![从图纸建模](docs/images/model.jpg) | ![图纸预览](docs/images/pdf.jpg) |

## 安装

需要 macOS 14 或更新版本、Apple 芯片。

1. 在 [Releases](../../releases) 下载 DMG，把 AIsysTwin 拖进“应用程序”。
2. 安装包没有经过 Apple 公证，第一次打开会被拦截。请到“系统设置 → 隐私与安全性”，点“仍要打开”。只对您信任的来源这样做，也可以自己构建。
3. 使用 AI 助手需要有 GitHub Copilot 权限的账号，在软件里点“登录 GitHub Copilot”。不登录也能打开、编辑和发布模型。

安装包已自带 Node.js 和 GitHub Copilot CLI，不需要另外安装。

**第一次使用**：打开 AIsysTwin，把 [示例平面图](examples/site-plan.pdf) 拖到 AI 助手，输入“按这张图建一个厂区模型”。完整说明见 [使用说明](desktop/README.md)。

## 自己构建

需要 Apple 芯片的 Mac、Xcode Command Line Tools，以及从 nodejs.org 或 nvm 安装的 Node.js 20 或更新版本（Homebrew 版 Node 依赖本机库，不能打包）。

```sh
git clone https://github.com/DanielYongZhang/AIsysTwin.git
cd AIsysTwin
npm install
npm test
npm run build
node desktop/install.mjs
```

`npm run build` 生成 `desktop/release/` 下的 DMG，`install.mjs` 把它安装到 `~/Applications`。

| 目录 | 内容 |
| --- | --- |
| `desktop/*.swift` | 窗口、文件访问、发布 |
| `desktop/*.cpp`、`*.hpp` | NWD 解析 |
| `desktop/viewer.mjs`、`overlay.mjs`、`elements.mjs` | 三维显示、设备和可编辑元素 |
| `desktop/tools.mjs`、`runner.mjs`、`agent.mjs` | AI 可用的工具、执行和对话 |
| `desktop/studio.mjs`、`page-edit.mjs` | 应用沙箱和页面编辑 |
| `desktop/ifc-*.mjs`、`export.mjs`、`handoff.mjs` | IFC 读写和导出 |
| `desktop/portable/` | Windows 实验版，功能较少，未经验收 |

## 隐私

- 模型在本机解析。使用 AI 时，需求、附件、查到的构件名称与属性、截图和应用源码会发送给 GitHub Copilot，首次发送前会征求同意。
- AI 读取项目文件夹里的文件内容前会逐个询问。
- 发布的网页包含真实模型几何，能打开网页的人就能取得其中的模型。

## 已知限制

- 生成的是概念模型，不能用于施工、测量或碰撞审查；看不到的部分会标为“推测”。
- NWD 仅支持已测试的格式，大模型按精简层显示。NWD、RVT 不能直接写出，转换脚本尚未在真实 Navisworks、Revit 环境验证。
- 只读取现场数据，不下发控制指令。不能代替 DCS、SIS 等安全系统。
- 界面目前只有中文。

## 参与

欢迎提交 Issue 和 Pull Request。**请不要上传有保密要求的工程模型或图纸**；报告模型读取问题时，请说明软件版本和报错文字。提交代码前请运行 `npm test`。

## 许可

代码以 [MIT](LICENSE) 许可发布。第三方组件见 [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES.md)；GitHub Copilot CLI 使用其自己的许可，且需要单独的账号权限。

本项目是独立项目，与 Autodesk、GitHub、Microsoft 没有隶属或背书关系。Navisworks、Revit、AutoCAD 是 Autodesk 的商标，GitHub Copilot 是 GitHub 的商标。
