# AI Code View「爱码视」

在 GitHub 个人或组织仓库首页，找到文件列表上方绿色的 **Code** 按钮。点击它右侧的 **阅读（Read）**，就能在默认站点打开当前仓库。悬停可切换到其他站点。

![GitHub 文件列表上方的阅读菜单](docs/use.png)

## 安装与使用

从 [Chrome 应用商店](https://chromewebstore.google.com/detail/diemcoeopjkfebcjlppfabjncmjefelm) 或 [Microsoft Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/kchlpiplbhflmfclcjgkdkcbnplmlojl) 安装。Firefox 桌面版可使用下方的源码构建步骤临时加载。

安装或更新扩展后，请刷新已打开的 GitHub 标签页。1.0.4 新增 Google Code Wiki、GitDiagram 和 GitHubTree，保留了 1.0.3 对登录后部分仓库缺少阅读按钮的修复。

- **显示位置**　仓库首页或分支根目录有绿色 Code 菜单时，阅读按钮紧跟在其右侧。工具栏空间不足时会收起为图标，空间仍不足时隐藏。按钮不会出现在 GitHub 全局导航中。
- **快捷键**　在已识别的仓库页面可使用快捷键，包括没有 Code 菜单的文件页和 Issues 页。编辑文本时不会触发快捷键。
- **打开目标**　默认在新标签页打开 GitHub.dev。扩展打开的是仓库，文件路径、分支和行号不会附加到目标网址。

悬停在「阅读」按钮上，弹出菜单会分组列出已启用的站点。全新安装时有八个选项。

| 菜单分组 | 内置站点 |
| --- | --- |
| AI 分析 | ZRead、DeepWiki、Google Code Wiki、GitDiagram |
| 源码阅读 | GitHub1s、GitHub.dev、Sourcegraph、GitHubTree |

Google Code Wiki 提供 AI 生成的项目文档，部分公开仓库尚未收录。GitDiagram 展示项目架构图，打开没有缓存的公开仓库时，服务可能自动生成架构图并公开保存。GitHubTree 可浏览目录树和文件详情。

## 设置

点击浏览器工具栏中的扩展图标进入设置。选择默认站点和打开方式后点击「保存设置」。

![默认站点与打开方式](docs/general.png)

在「站点管理」中使用眼睛图标启用或停用内置站点。

![站点管理](docs/site-manage.png)

在「快捷键」中可以关闭全部快捷键，或分别调整组合键。默认使用 Ctrl + Shift + 数字 1 至 5，依次对应 GitHub1s、GitHub.dev、Sourcegraph、ZRead、DeepWiki。三个新增站点均未预设快捷键，可按需分配。

![快捷键设置](docs/shortcut.png)

## 从旧版升级

升级后无需重置设置。扩展会保留默认站点、打开方式、快捷键、站点顺序、停用状态和自定义站点。读取旧配置时只在内存中补齐缺少的新站点，保存设置或修改站点时才写入浏览器。已有相同 ID 或网址模板的站点会继续使用原配置。

新增站点默认启用。如果升级前已停用全部站点，新增站点也会保持停用。要重新显示「阅读」按钮，请在「站点管理」中启用至少一个站点。

## 权限与隐私

扩展只申请 `storage` 权限，使用浏览器的 `storage.sync` 保存站点偏好和快捷键。具体同步行为取决于浏览器及用户的同步设置。静态内容脚本仅匹配 `https://github.com/*`。

点击阅读按钮、选择菜单项或使用快捷键时，所选网站会通过目标 URL 收到仓库所有者和名称。打开私有仓库前，请确认可以向目标网站分享这些信息。Firefox 版在安装时将此用途声明为 `browsingActivity`。扩展不会在后台把仓库列表或浏览历史发送给开发者。

## 开发与验证

使用 Node.js 24 和 pnpm 10。安装依赖后执行类型检查。

```sh
pnpm install --frozen-lockfile
pnpm compile
```

首次运行测试前执行 `pnpm exec playwright install chromium`，或将 `CHROMIUM_PATH` 指向已安装的 Chrome for Testing。运行 `pnpm test` 可构建三个浏览器版本、检查权限和清单，并在隔离的 Chromium 中离线验证工具栏定位、页面切换、菜单、快捷键与设置同步。

| 目标 | 开发构建 | 分别打包 |
| --- | --- | --- |
| Chrome | `pnpm build` | `pnpm zip` |
| Edge | `pnpm build:edge` | `pnpm zip:edge` |
| Firefox 桌面版 140 及以上 | `pnpm build:firefox` | `pnpm zip:firefox` |

运行 `pnpm zip:all` 可在 `.output/` 生成三份扩展 ZIP 和一份供 Firefox 审核的源码 ZIP。Firefox 在 `about:debugging` 的「此 Firefox」页面临时加载 `.output/firefox-mv3/manifest.json`。审核复现步骤见 [BUILD.md](BUILD.md)。

发布前请在真实的个人仓库和组织仓库检查 Code 与阅读按钮的间距、菜单点击、窄屏布局，以及进入文件页、Issues 页再返回时的显示状态。

维护者可推送受保护的 `vX.Y.Z` 标签，自动创建 GitHub Release 并分别向 Chrome、Edge 和 Firefox 提交更新。配置、仅构建和单店重试见[发布操作指南](docs/store/automation.md)。
