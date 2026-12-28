# 发布扩展更新

推送受保护的 `vX.Y.Z` 标签后，[GitHub Actions](../../.github/workflows/build.yml) 会先构建、测试并发布 GitHub Release，再由三个独立任务向已有商店条目提交更新。**提交成功只表示商店已受理。** 审核结果和上架时间以各商店后台为准。首次创建条目及更新详情、截图和隐私声明需在后台完成，参见[商店资料](README.md)。

## 发布新版本

1. 确认下方三个发布环境已配置。将 `package.json` 的 `version` 改为高于上一正式版的 `X.Y.Z`，合并到 `main`，等待分支构建通过。
2. 确认远端 `main` 的最新提交正是待发布版本。以下命令以 `1.2.3` 为例，操作前替换为实际版本。

   ```sh
   git fetch origin main
   git log -1 --oneline origin/main
   git show origin/main:package.json
   git tag v1.2.3 origin/main
   git push origin refs/tags/v1.2.3
   ```

3. 在 Actions 的 **Build and release AI Code View** 中分别查看 `release`、`Chrome store`、`Edge store` 和 `Firefox store`。标签必须与包版本完全匹配，指向 `main` 历史中的提交。工作流不会覆盖已发布的附件。发现同名草稿时，先核对草稿和运行日志。

Release 附件包括三份扩展 ZIP、Firefox 审核源码包 `ai-code-view-X.Y.Z-sources.zip`、`report.json` 和 `SHA256SUMS`。Firefox 提审使用这份专用源码包。手动复现时请保留 `.gitignore`，按 [BUILD.md](../../BUILD.md) 重新构建并比较解压后的文件内容。CI 会执行相同检查。

## 仅构建或重试单店

分支推送和拉取请求只运行构建与验证。也可在仓库根目录使用已登录的 GitHub CLI 手动运行。以下两条命令按需任选。

```sh
# 仅构建，产物在 Actions 中保留 14 天
gh workflow run build.yml --ref main -f retry_store=none

# 仅重试 Firefox，替换为原发布标签。也可选 chrome 或 edge
gh workflow run build.yml --ref v1.2.3 -f retry_store=firefox
```

单店重试只接受**最新正式 Release 的原受保护标签**。工作流重新下载附件，核对提交、版本和 SHA-256，不重新构建。

若某店暂时不能提交，在推送标签前将对应环境的变量 `STORE_ENABLED` 设为 `false`。该任务可显示绿色，运行摘要会注明 `No package submitted`。恢复为 `true` 或删除变量后，按原标签重试该店。

## 排查提交状态

在标签对应提交的检查列表中查看 `ai-code-view/vX.Y.Z/<商店>` 及关联运行日志。再到商店后台核对扩展、版本号、草稿和审核记录。核对期间不要重新上传、撤审或移动标签。

| 现象 | 处理 |
| --- | --- |
| `success` | 同一提交、标签和商店会跳过重复提交。到后台跟踪审核。 |
| 旧版仍在审核 | Chrome 遇到其他待审或暂存版本会停止。Firefox 会检查含待审版本的列表，首次审核未通过前暂停新版本提交。Edge 由 Partner Center 返回操作结果。旧版处理完毕后再重试。 |
| 缺少配置或明确失败 | 修复对应环境或商店问题后，单独重试。若需修改扩展代码，递增版本重新发布。 |
| `pending` 或请求超时 | 对照 [Chrome 开发者后台](https://chrome.google.com/webstore/devconsole/)、[Partner Center](https://partner.microsoft.com/dashboard) 或 [AMO 开发者中心](https://addons.mozilla.org/developers/) 核实结果，勿直接清除状态。Edge 的处理方式取决于已记录的操作 ID。 |

### Edge 上传和提审中断后如何处理

Edge 先上传 ZIP 更新草稿，再提交当前草稿供审核。两个阶段各有一个操作 ID。查询返回 HTTP 202 且尚无明确结果时，脚本会继续轮询，最多查询 45 次。正常运行中，上传成功后脚本会再次核对最新正式标签和 Edge 包的 SHA-256，核对通过才会提交草稿。

| `pending` 记录 | 按原标签重试 Edge 时的行为 |
| --- | --- |
| `Edge upload operation <ID>` | 只查询原上传操作。即使上传成功，也无法据此确认当前草稿未被替换，任务会停止并保留 `pending`。在 Partner Center 核对包版本、文件名与上传记录，确认没有其他改动或在审提交后，再提交这份草稿。 |
| `Edge operation <ID>` | 只查询原提审操作。明确成功后记为 `success`，无需再次提交。 |
| 只有 `Edge upload requested`、`Edge publish requested` 或结果不明 | 自动重发会被阻止。先核对运行日志、草稿和审核记录。**不要重复上传或提审**，尤其是后台已显示 `In review` 时。 |

按标签重试使用该标签指向的工作流和脚本。上述 HTTP 202 处理和上传 ID 记录从包含修复的下一个正式标签生效。重跑 `v1.0.4` 仍会使用原代码，不会加载 `main` 上的修复。

## 首次配置

在仓库规则中保护 `v*` 标签，限制创建、移动和删除。到 **Settings → Environments** 创建以下环境，部署来源仅允许 `v*` 标签。按表分别填写环境变量和环境密钥。

| 环境 | Variables | Secrets |
| --- | --- | --- |
| `store-chrome` | `CWS_AUTH_MODE=service-account`、`GOOGLE_WORKLOAD_IDENTITY_PROVIDER`、`GOOGLE_SERVICE_ACCOUNT` | 使用 OIDC 时无需长期密钥 |
| `store-edge` | 无必填项 | `EDGE_CLIENT_ID`、`EDGE_API_KEY` |
| `store-firefox` | 无必填项 | `AMO_JWT_ISSUER`、`AMO_JWT_SECRET` |

Chrome 的 Google 身份联合配置应限于本仓库、受保护的发布标签和 `store-chrome` 环境，并允许该身份以商店绑定的服务账号获取短期令牌。若改用 OAuth，清除 `CWS_AUTH_MODE`，配置 `CWS_CLIENT_ID`、`CWS_CLIENT_SECRET`、`CWS_REFRESH_TOKEN` 三项密钥。可选变量 `CWS_PUBLISHER_ID` 必须与[发布脚本](../../scripts/ci/stores.py)中的发布者一致。

工作流默认仅有 `contents: read`。Release 任务使用 `actions: read` 和 `contents: write`。商店任务另需 `statuses: write` 记录提交结果，仅 Chrome 需要 `id-token: write`。GitHub 自动提供工作流令牌，商店凭据只填入各自环境的 Secrets。
