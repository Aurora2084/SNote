<div align="center">
  <img src="build/icon.svg" alt="SNote Icon" width="96" />
  <h1>SNote</h1>
  <p><strong>Structured· Notes · Organized with Typst & Embeddings</strong> — 基于 Electron 的双链 Typst 知识库与科研笔记软件</p>
</div>

---

## 核心特性 (Features)

- **Typst 实时排版与静默诊断**：基于 CodeMirror 6 与本地 `typst` CLI 提供实时 SVG 预览，编译失败静默保留上次有效视图，仅在主动点击时展示诊断信息；PDF 导出内置静态中文字体回退链（`Libertinus Serif` / `Microsoft YaHei` / `SimSun` / `SimHei`），避免可变字体乱码。
- **双向链接与知识图谱**：支持 Obsidian 风格 `[[wikilinks]]`、出链/反向链接（Backlinks）、未链接提及（Unlinked Mentions）一键转链、重命名自动全库改写链接，以及可交互力学图谱视图。
- **内置 PDF 阅读与批注**：基于 `pdfjs-dist` 支持文本高亮、区域框选高亮、引脚批注与 Typst 引用导出（sidecar JSON 持久化）。
- **手绘草稿画板**：在编辑器中一键创建并嵌入 `.sketch.json` + `.svg` 矢量手绘草稿，直接在 Typst 中通过 `#image(...)` 引用。
- **HyperSnips 数学补全**：内置 `.hsnips` 引擎（自动触发、数学上下文感知、正则扩展及 Tab 占位符跳转），默认提供 [snippets/typst.hsnips](snippets/typst.hsnips)。
- **本地 GraphRAG 与手动 AI 重构**：混合 BM25 + 256 维本地 TF-IDF 向量 + 双链邻居扩展检索；支持手动触发大模型重构（默认适配 DeepSeek `deepseek-flash` 接口），自动结合 RAG 检索将文档词汇与已有双链关联。
- **Swiss Grid Studio 界面 & 严格单目录隔离**：极简 Swiss Light / Slate Dark 双主题与无边框窗口标题栏集成；便携与安装版均将 `note/`、`hsnips/`、`rag/`、`data/` 全部收敛在安装目录内，不向系统 `%APPDATA%` 或 `%TEMP%` 写入运行时文件。

---

## 快速开始 (Development)

### 环境要求
- **Node.js** >= 20
- **Typst CLI**（`typst` 需在系统 `PATH` 中；打包脚本会自动把本机 `typst.exe` 打包进便携目录 `bin/`）

### 安装与运行

```powershell
# 1. 安装依赖
npm install

# 2. 启动开发模式 (Vite + Electron)
npm run dev

# 3. 运行单元测试 (Vitest)
npm test
```

### 构建与打包 (Build & Packaging)

```powershell
# 生成应用图标 (build/icon.png & build/icon.ico)
npm run build:icon

# 完整类型检查 + Electron/Renderer 生产构建
npm run build

# 打包为免安装单目录便携版 -> release/SNote/
npm run package

# 打包为标准 Windows NSIS 安装程序 -> release/SNote-Setup-0.1.0.exe
npm run package:installer
```

---

## 目录结构 (Project Structure)

- `src/`：React + CodeMirror 6 渲染进程界面（编辑器、SVG 预览、PDF 阅读批注、手绘草稿、GraphRAG 面板、图谱、重构弹窗）
- `electron/`：Electron 主进程与本地服务（Vault 索引、Typst 编译与 PDF 导出、GraphRAG、HyperSnips 加载、便携路径隔离）
- `shared/`：双链解析、HyperSnips 解析与展开、GraphRAG 分块与排序、AI 重构校验及单元测试
- `scripts/`：图标构建、Electron/Vite 构建脚本、便携打包、RAG 预索引及 NSIS 安装程序脚本
- `snippets/`：默认 `typst.hsnips` 数学片段库
- `sample-vault/`：默认示例双链笔记库
- `build/`：应用图标资源（`icon.svg`、`icon.png`、`icon.ico`）
