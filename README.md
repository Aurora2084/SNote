<div align="center">
  <img src="build/icon.svg" alt="SNote Icon" width="96" />
  <h1>SNote</h1>
  <p><strong>Structured· Notes · Organized with Typst & Embeddings</strong> — 基于 Electron 的双链 Typst 知识库与科研笔记软件</p>
</div>

---

## 核心特性 (Features)

- **Typst 实时排版与静默诊断**：基于 CodeMirror 6 与本地 `typst` CLI 提供实时 SVG 预览，编译失败静默保留上次有效视图，仅在主动点击时展示诊断信息；PDF 导出内置静态中文字体回退链（`Libertinus Serif` / `Microsoft YaHei` / `SimSun` / `SimHei`），避免可变字体乱码。
- **VS Code 风格多栏分屏工作区**：支持横向/纵向递归分屏（Split Right / Split Down），各分屏拥有独立标签栏，便于同时编辑 Typst 源码、阅读 PDF、查看 3D 晶体结构或运行 Jupyter Notebook。
- **VS Code 风格插件体系（先安装、再启用/启动）**：外挂扩展能力默认不预装；侧边栏提供「插件」管理视图，支持从离线插件目录一键安装或导入本地 `.snote-plugin.zip`、SHA-256 校验、启用/禁用、卸载，以及对未安装后缀文件（`.cif` / `.ipynb`）的弹窗引导；所有插件与目录索引均保存在应用根目录的 `plugins/` 与 `extensions/` 内。
- **官方外挂服务插件 & 本地服务视口**：提供内置安全沙盒视口（仅限本地 loopback 服务），配套官方插件 `snote.cif-viewer`（本地 Python 3D 晶体结构查看器，支持截图插图与独立 HTML 导出）与 `snote.jupyter-bridge`（安全接入本地 Jupyter Lab，支持 Token 自动识别与截图回插笔记）。
- **双向链接与知识图谱**：支持 Obsidian 风格 `[[wikilinks]]`、出链/反向链接（Backlinks）、未链接提及（Unlinked Mentions）一键转链、重命名自动全库改写链接，以及可交互力学图谱视图。
- **内置 PDF 阅读与批注**：基于 `pdfjs-dist` 支持文本高亮、区域框选高亮、引脚批注与 Typst 引用导出（sidecar JSON 持久化）。
- **手绘草稿画板**：在编辑器中一键创建并嵌入 `.sketch.json` + `.svg` 矢量手绘草稿，直接在 Typst 中通过 `#image(...)` 引用。
- **HyperSnips 数学补全**：内置 `.hsnips` 引擎（自动触发、数学上下文感知、正则扩展及 Tab 占位符跳转），默认提供 [snippets/typst.hsnips](snippets/typst.hsnips)。
- **本地 GraphRAG 与手动 AI 重构**：混合 BM25 + 256 维本地 TF-IDF 向量 + 双链邻居扩展检索；支持手动触发大模型重构（默认适配 DeepSeek `deepseek-flash` 接口），自动结合 RAG 检索将文档词汇与已有双链关联。
- **Swiss Grid Studio 界面 & 严格单目录隔离**：极简 Swiss Light / Slate Dark 双主题与无边框窗口标题栏集成；便携与安装版均将 `note/`、`hsnips/`、`rag/`、`plugins/`、`extensions/`、`data/` 全部收敛在安装目录内，不向系统 `%APPDATA%` 或 `%TEMP%` 写入运行时文件。

---

## 快速开始 (Development)

### 环境要求
- **Node.js** >= 20
- **Typst CLI**（`typst` 需在系统 `PATH` 中；打包脚本会自动把本机 `typst.exe` 打包进便携目录 `bin/`）
- **Python** >= 3.10（可选，用于运行 `snote.cif-viewer` 3D 查看器插件及 Python 单元测试）
- **NSIS (`makensis`)**（可选，用于生成 Windows 标准 `.exe` 安装包；也可通过 `electron-builder` 缓存提供）

### 安装与运行

```powershell
# 1. 安装依赖
npm install

# 2. 启动开发模式 (Vite + Electron)
npm run dev

# 3. 运行 Vitest 单元测试
npm test

# 4. 运行 Python CIF 插件单元测试
python -m unittest discover -s tools -p "test_*.py" -v
```

### 插件开发与打包 (Plugins & Distribution)

```powershell
# 构建所有官方插件为 .snote-plugin.zip 并生成 dist-plugins/catalog.json
npm run build:plugins

# 快速创建自定义插件脚手架 (位于 plugins-src/<plugin-id>/)
npm run plugin:create -- <plugin-id> [--name "<Display Name>"] [--port <port>] [--ext <.ext>]

# 生成应用图标 (build/icon.png & build/icon.ico)
npm run build:icon

# 完整类型检查 + Electron/Renderer 生产构建
npm run build

# 打包为免安装单目录便携版 -> release/SNote/
npm run package

# 打包为标准 Windows NSIS 安装程序 -> release/SNote-Setup-0.1.0.exe
npm run package:installer

# 一键全流程构建（单测 -> 插件打包 -> 生产构建 -> 便携目录与 Zip -> NSIS 安装包）
npm run build:all
# 或使用 PowerShell 包装脚本（支持 -SkipTests / -SkipInstaller 参数）
.\build.ps1
```

### GitHub Actions 自动构建 (CI/CD)

仓库内置 [.github/workflows/build.yml](.github/workflows/build.yml)，在 `windows-latest` Runner 上自动配置 Python、Typst CLI 与 NSIS 并执行 `node scripts/build-all.mjs`：
- 推送或 PR 到 `main` 分支（及手动 `workflow_dispatch`）会自动验证单测并上传 `snote-windows-dist` 构建产物（`.snote-plugin.zip`、`catalog.json`、便携版 Zip、NSIS 安装包）。
- 推送 `v*` 版本标签时自动发布 GitHub Release 并附带上述分发文件。

---

## 目录结构 (Project Structure)

- `src/`：React + CodeMirror 6 渲染进程界面（分屏工作区、SVG 预览、PDF 阅读批注、手绘草稿、GraphRAG 面板、图谱、重构弹窗、插件管理侧栏与本地服务视口）
- `electron/`：Electron 主进程与本地服务（Vault 索引、Typst 编译与 PDF 导出、GraphRAG、HyperSnips 加载、插件管理器、本地服务进程调度、便携路径隔离）
- `shared/`：双链解析、分屏布局树、零依赖 ZIP 编解码、HyperSnips 解析与展开、GraphRAG 分块与排序、AI 重构校验及类型定义
- `plugins-src/`：官方插件源码目录（`snote.cif-viewer`、`snote.jupyter-bridge` 等 `snote-plugin.json` 清单与构建脚本）
- `tools/`：CIF 3D 晶体结构查看器 Python 服务源码、示例晶体文件与 `unittest` 用例
- `scripts/`：图标构建、插件打包与脚手架、Electron/Vite 构建、便携打包、全量分发脚本 `build-all.mjs` 及 NSIS 安装程序脚本
- `build.ps1` & `.github/workflows/build.yml`：Windows 一键打包脚本与 GitHub Actions CI/CD 工作流
- `snippets/`：默认 `typst.hsnips` 数学片段库
- `sample-vault/`：默认示例双链笔记库
- `build/`：应用图标资源（`icon.svg`、`icon.png`、`icon.ico`）

---

## 开源协议 (License)

本项目基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源。
