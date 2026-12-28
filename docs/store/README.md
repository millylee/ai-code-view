# AI Code View / 爱码视 商店资料

本目录保存可直接粘贴的文本。截图及宣传图生成到 `.output/store-assets/`，不放入浏览器扩展安装包。

## Microsoft Edge Add-ons

此次上传后，Partner Center 从扩展包识别出 `zh_CN` 和 `en`。语言条目以后台实际显示为准。若旧版的 `en_US` 已并入 `en`，只需填写一次英文资料。若仍单独列出 English (United States)，可复用同一份英文文案和截图。

| Partner Center 语言 | 详细描述 | 截图目录 |
| --- | --- | --- |
| English (`en`) | [英文](edge.en.txt) | `en/` |
| Chinese (China) (`zh_CN`) | [简体中文](edge.zh-CN.txt) | `zh-CN/` |

名称和短描述取自包中的本地化清单。详情使用带分组和项目符号的纯文本，每个语言版本分别填写。沿用原有条目的分类和支持信息。更新截图时按 01–04 顺序替换，避免保留按钮在全局搜索栏旁的旧图。

可选英文搜索词为 `GitHub`、`code viewer`、`code search`、`AI documentation`、`keyboard shortcuts`。中文搜索词为 `GitHub`、`源码阅读`、`代码搜索`、`AI 项目文档`、`快捷键`。

### Privacy

**Single purpose**

Open the current GitHub repository in a user-selected tool for browsing source files, searching code, reading AI-generated documentation or viewing architecture diagrams.

**Storage permission**

Save the default site, enabled tools, tab preference and keyboard shortcuts in browser.storage.sync. The extension does not store browsing history.

**Host access**

The content script runs only on https://github.com/* to identify repositories, add Read next to Code and handle configured shortcuts. It reads the owner and repository name from the URL and repository metadata or navigation links. The browser opens a link containing the owner and repository name at the chosen site only when the user clicks Read, selects a menu item or uses a configured shortcut.

**Remote code** 选择 No。跳转到外部站点时，扩展不会把目标站点脚本加载为扩展代码。

**Data usage** 如实披露仓库 URL 中的所有者与仓库名，以及扩展在页面上读取的仓库标识。它们只用于用户发起的跳转。快捷键在浏览器内匹配，不记录按键，不收集源文件。结合表单中的具体定义与[当前隐私政策](https://ai-code-view.milly.me/privacy-policy.html)核对声明。

## Firefox Add-ons

桌面版首次上架可用 Web Development 分类。英文名称为 AI Code View，简体中文名称为爱码视。许可协议按项目 LICENSE 选择 BSD 2-Clause。若表单仅有其他版本的 BSD 选项，请选自定义并填写完整许可文本。

| 字段 | English (US) | 简体中文 |
| --- | --- | --- |
| Summary | Open the Read menu next to Code to browse source files, search code, or explore a GitHub repository’s AI docs and diagrams. | 从 GitHub 仓库 Code 按钮旁的「阅读」菜单打开工具，浏览源码、搜索代码、阅读 AI 文档或查看架构图。 |
| Description | [英文 Markdown](firefox.en.md) | [中文 Markdown](firefox.zh-CN.md) |
| Privacy policy | [英文](privacy.en.txt) | [中文](privacy.zh-CN.txt) |

将对应语言的 Markdown 源文直接粘贴到 AMO 的 Description 字段，保留加粗标记、空行和以 `* ` 开头的列表。AMO 共用一套截图，建议选择英文图，为每张图填写本地化说明。

| 顺序 | English (US) | 简体中文 |
| --- | --- | --- |
| 01 | Hover over Read next to Code to choose a tool for this repository. | 在 Code 右侧的「阅读」上悬停，选择打开仓库的工具。 |
| 02 | Choose a default site and decide whether to keep GitHub open in a separate tab. | 设置默认站点，选择是否在新标签页中打开。 |
| 03 | Show or hide individual sites in the Read menu. | 选择要在「阅读」菜单中显示的站点。 |
| 04 | Set a shortcut for each site or turn shortcuts off. | 为每个站点单独设置快捷键，或关闭快捷键功能。 |

[项目主页](https://github.com/millylee/ai-code-view) · [支持与反馈](https://github.com/millylee/ai-code-view/issues)

### Notes for reviewers

Visit https://github.com/jirengu-inc/animating-resume on a desktop with a wide window. No GitHub login is needed to see Read next to the green Code button above the file list. On a fresh installation, hover over Read to see eight tools grouped under AI Analysis and Source Reading. Click Read to open the repository in GitHub.dev, or choose GitHub1s in the menu and check the destination URL. Click the extension icon to change the default site, tab behavior, visible sites and shortcuts. Version 1.0.4 keeps existing site settings and adds Google Code Wiki, GitDiagram and GitHubTree without preset shortcuts.

The destination URL includes the repository owner and name. Google Code Wiki covers select public repositories. For a public repository without a cached diagram, GitDiagram may read its source code, generate an architecture diagram automatically and save it publicly. GitHubTree shows the directory tree and file details.

For Firefox, the submission includes a separate source archive with build instructions. The extension bundles its executable code locally.

## 图片与复现

在仓库根目录使用现有依赖运行 `pnpm build` 和 `node docs/store/capture.mjs`。脚本使用临时 Chromium 配置，加载 `.output/chrome-mv3`，访问上方公开仓库并截取真实菜单与扩展设置页。可用 `CHROMIUM_PATH` 选择 Chrome for Testing 可执行文件，用 `EXTENSION_DIR` 指定已构建扩展目录。截图不包含浏览器工具栏，三店共用同一套扩展 UI。

| 文件 | 用途 |
| --- | --- |
| `en/*.png`、`zh-CN/*.png` | 每语种 4 张 1280×800 截图。Edge 与 Chrome 分语言，Firefox 共用英文组。 |
| `icon-128.png` | Edge、Chrome 和 Firefox 均上传 128×128 图标。 |
| `tile-440.png`、`tile-1400.png` | 440×280 与 1400×560 无文字宣传图，适用于 Edge 与 Chrome。 |
| `preview.png` | 仅供核对，勿上传。 |

## 官方参考

- [Edge 提交流程、权限及各语言字段](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) · [开发者政策](https://learn.microsoft.com/en-us/legal/microsoft-edge/extensions/developer-policies)
- [Firefox 摘要与多语言截图说明](https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/) · [数据披露政策](https://extensionworkshop.com/documentation/publish/add-on-policies/)
- [Chrome Web Store 截图与宣传图](https://developer.chrome.com/docs/webstore/images)
