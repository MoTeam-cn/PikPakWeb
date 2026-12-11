# PikPak Edge

把 [PikPakWeb](https://github.com/UallenQbit/PikPakWeb)（PHP 版第三方 PikPak 客户端）的**接口请求逻辑**移植到边缘运行时的站点平台：一份平台无关的边缘函数 + 一套自写的 Vue 3 / Naive UI 前端，可原样部署到 **Cloudflare Pages** 或 **EdgeOne Makers**。

仓库：[MoTeam-cn/PikPakWeb](https://github.com/MoTeam-cn/PikPakWeb)

- 前端：Vue 3 + TypeScript + Webpack + SCSS + Naive UI + Pinia + Vue Router（UI 全部自写，未用任何现成模板）
- 后端：`edge-core/` 纯 Web 标准实现（fetch / Request / Response），零 Node 依赖
- 适配层：`functions/`（Cloudflare Pages Functions）、`cloud-functions/`（EdgeOne Makers Cloud Functions）各一行转发
- 登录前置：应用内嵌人机校验弹窗（校验页 iframe + 自动回传 token）
- 状态：**第一轮移植完成** —— 登录/注册、文件浏览、批量操作、回收站、离线下载、秒传、容量、会员、邀请全部打通
- 预览与下载：视频 / 音频 / 图片 / PDF / DOCX / XLSX / 文本 / ZIP 各有真实渲染器；下载弹窗先确认「获取成功」，再让用户选本站代理 / 域名直链 / IP 直链
- 交互：桌面单击选中、双击打开文件夹 / 预览文件；触屏单击直接打开；行内「更多」和右键菜单都带「删除」「导出秒传链接」
- 秒传链接：列表里选文件导出成一条 `pikpak-edge://import?hash=…&size=…&name=…`，对方在「秒传导入」里整段粘贴即可，不用再分开填三个框
- 图标与移动端：官方 PikPak 图标生成 favicon / apple-touch / maskable 与 `site.webmanifest`；≤720px 收起页头副信息、表格切紧凑列、页面头换行，手机上一屏能完成浏览 / 预览 / 导入导出

## 架构

```
浏览器 (Vue 3 + Naive UI)
        │  POST /api/rpc   { action, params }   +  x-pikpak-token
        ▼
边缘函数（两个平台共用同一份 handler）
  edge-core/pikpak-core.js     动作路由 / 下载代理 / 错误翻译
  edge-core/pikpak-client.js   上游 fetch / 配置 / Status 码表
        │  Bearer token
        ▼
PikPak 官方接口
  user.mypikpak.com        登录、验证码、注册、资料
  api-drive.mypikpak.com   文件、任务、容量、会员
```

设计要点：

1. **无状态**：访问令牌只存在浏览器 localStorage，经 `x-pikpak-token` 传给边缘函数，边缘侧不落库、不需要 KV。
   两个平台都是「部署即用」，无需先开通存储。
2. **凭据不出边缘**：刷新令牌所需的 `client_secret` 只在边缘函数里出现，浏览器永远拿不到。
3. **平台无关**：Cloudflare Pages Functions 与 EdgeOne Makers Cloud Functions 的 EventContext 形状一致（`request` + `env`），
   所以适配层各只有一个函数。
4. **设备绑定**：登录时生成 16 位 `device_id` 并随会话保存，登录 / 刷新 / 所有上游调用统一带 `x-device-id`——
   PikPak 把令牌绑在设备上，设备对不上刷新就会回 `invalid_grant: AccessProhibited`（详见 docs/PORTING.md 第四节）。
5. **预览不手搓渲染器**：PDF 用 `pdfjs-dist`、DOCX 用 `docx-preview`、表格用 SheetJS、ZIP 用 JSZip 读目录、HLS 用 `hls.js`，
   全部动态 `import()`，首屏包不背这些体积；Office / 压缩包超过 48 / 64 MB 不做解析，直接引导下载。
6. **下载源可选**：代理（`/api/stream`，保留 Range 与文件名）、域名直链（`web_content_link` 原样）、IP 直链（DoH 解析 IPv4 后替换 host），
   选择记进本地 prefs，下次沿用；代理关闭或解析不到 IP 时对应项禁用并写明原因。
7. **秒传链接是一条可转发的文本**：导出时带上 gcid、字节大小、文件名；导入端只读一个文本框，能识别本站链接、带同名参数的 http(s) 链接、
   JSON、`hash|size|name` 和 `hash size name`，也能把 `1.5GB` 换算成字节；解析和校验都在前端完成（`src/utils/hashLink.ts`）。

## 目录

`@
pikpak-edge/
├── edge-core/                          平台无关边缘核心（每个文件 < 300 行）
│   ├── pikpak-core.js                  路由装配 / /api/stream 代理 / 健康检查
│   ├── pikpak-client.js                常量、PikPakError、fetch 封装、响应信封
│   ├── status-codes.js                 Status 码表 + 错误翻译
│   ├── captcha.js                      captcha_token 缓存与获取（复用机制）
│   ├── channels.js                     drive/user 请求通道 + 9 号错误重试
│   ├── actions-auth.js                 账号动作
│   ├── actions-files.js                文件动作
│   └── actions-extra.js                离线下载 + 账号数据
├── edge-node/proxy-fetch.js            Node 专用带代理 fetch（socks5 / http）
├── functions/api/[[default]].js        Cloudflare Pages 适配层
├── cloud-functions/api/[[default]].js  EdgeOne Makers 适配层
├── functions/_lib/  cloud-functions/_lib/   ← sync-core 生成的副本，勿手改
├── scripts/                            sync-core / 测试 / 代理自检
├── src/
│   ├── api/                            RPC 客户端、令牌存储与自动续期
│   ├── composables/                    useFeedback / useFileActions / useFileInteraction / useMediaQuery / useTableHeight
│   ├── components/
│   │   ├── common/                     PageHeader / EmptyState / StatCard
│   │   ├── dialogs/                    对话框（下载源、秒传导出/导入、人机校验等）
│   │   ├── preview/                    预览外壳 + 按格式的具体渲染器
│   │   └── files/                      FileTable / FilesToolbar
│   ├── stores/                         session / files / ui
│   ├── styles/                         SCSS：变量 / 混入 / 基础 / 组件 / 各视图
│   └── views/                          6 个页面（只做布局与状态）
├── webpack.config.cjs                  构建配置（dev 中间件直连 edge-core）
└── docs/                               API 契约、移植对照、部署说明
`@

## 快速开始

```bash
npm install
npm run dev            # http://localhost:5180（连真实 PikPak）

# 没有账号 / 上游限流时，用 mock 上游预览完整界面（假数据，请求链路仍是真实的）
npm run dev:mock       # 同上端口，登录任意邮箱密码即可，webpack-dev-server

本地 dev server 不另起后端进程：`webpack.config.cjs` 的 `setupMiddlewares` 把 `/api/*` 直接交给 `edge-core/pikpak-core.js`，与线上边缘函数跑的是同一份代码。

```bash
npm run typecheck      # vue-tsc，0 错误
npm test               # 离线 11 + 核心真上游 25 + 适配层 10 + 秒传链接 13 = 59 项断言
npm run build          # 产物在 dist/
```

## 接口一览

| 分组 | action | 说明 | 原 PHP 端点 |
|---|---|---|---|
| 账号 | `auth.login` | 邮箱密码登录（内含 captcha init） | Login.php |
| 账号 | `auth.refresh` | refresh_token 换新令牌 | （原项目缺失） |
| 账号 | `auth.verification.send` | 发送邮箱验证码 | GetVerifiedCode.php |
| 账号 | `auth.verification.verify` | 校验验证码 | Register.php 第一段 |
| 账号 | `auth.signup` | 注册建号 | Register.php 第二段 |
| 账号 | `auth.me` | 当前账号资料 | Login.php 内嵌 |
| 文件 | `file.list` | 目录列表 / 回收站列表 | List.php / List_RecycleBin.php |
| 文件 | `file.detail` | 文件详情与直链 | DownLoad.php |
| 文件 | `file.folder.create` | 新建文件夹 | CreateFolder.php |
| 文件 | `file.rename` | 重命名 | Rename.php |
| 文件 | `file.batch` | 批量 删除/恢复/复制/移动/彻底删除 | FileOperations.php |
| 文件 | `file.emptyTrash` | 清空回收站 | FileOperations.php |
| 文件 | `file.importByHash` | 秒传导入 | AddFileSignature.php |
| 离线 | `offline.add` | 添加离线任务 | AddOffline.php |
| 离线 | `offline.list` | 任务列表 | Lisst_Task.php |
| 离线 | `offline.delete` | 删除任务 | DeleteOffline.php |
| 账号数据 | `about.quota` | 容量 | GetUserQuota.php |
| 账号数据 | `vip.info` | 会员状态 | VIPExpiredTime.php |
| 账号数据 | `vip.activate` | 兑换会员码 | MemberCode.php |
| 账号数据 | `invite.info` | 邀请奖励 | InviteInfo.php |

完整契约与错误码见 [docs/API.md](docs/API.md)，逐文件移植对照与差异说明见 [docs/PORTING.md](docs/PORTING.md)。

## 部署

完整步骤见 [docs/DEPLOY.md](docs/DEPLOY.md)。本地最短路径：

```bash
npm run sync:core && npm run build

# EdgeOne Makers（首次加 -n 项目名）
npx edgeone makers deploy -n pikpakweb

# Cloudflare Pages（首次先 project create）
npx wrangler pages project create pikpakweb --production-branch=main
npx wrangler pages deploy dist --project-name=pikpakweb
```

也提供 GitHub Actions 手动工作流 `.github/workflows/deploy.yml`，可选发到 EdgeOne Makers 或 Cloudflare Pages：

```bash
gh workflow run deploy.yml -f target=cloudflare-pages
gh workflow run deploy.yml -f target=edgeone-makers
```

需要在仓库 Actions Secrets 里配置 `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`，或
`EDGEONE_PAGES_API_TOKEN`；项目名可用 `CLOUDFLARE_PAGES_PROJECT` / `EDGEONE_PROJECT` 变量覆盖。
详见 [docs/DEPLOY.md](docs/DEPLOY.md#4-github-actions-部署推荐)。

部署前必须执行 `npm run sync:core`：两个平台的构建器都不保证追踪跨目录相对引用，核心代码会被复制进各自函数目录。

## 环境变量（可选，不配也可跑）

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PIKPAK_CLIENT_ID` | `YNxT9w7GMdWvEOKa` | PikPak 客户端 ID |
| `PIKPAK_CLIENT_SECRET` | 内置公开 Web 客户端密钥 | 仅刷新令牌时使用 |
| `PIKPAK_USER_AGENT` | `PikPakWeb/0.1.0 (build <hash>)` | 上游 User-Agent；登录被风控 409 时可临时覆盖成浏览器 UA |
| `PIKPAK_BUILD_HASH` | `dev` | 构建 hash；部署工作流在 `sync:core` 时把短提交号写进 `_lib/build-info.js`，本地默认 `dev` |
| `PIKPAK_TIMEOUT_MS` | `20000` | 上游超时 |
| `PIKPAK_PROXY_DOWNLOAD` | `1` | 设为 `0` 关闭 `/api/stream` 直链代理 |
| `PIKPAK_AUTH_MODE` | `legacy` | `legacy` 与 PikPakWeb 请求体逐字段一致；`strict` 为 alist 形态（带 client_secret + device 绑定） |
| `PIKPAK_CAPTCHA_META` | `username` | captcha 的 meta 键：`username`（上游要求）/ `email`（PikPakWeb 写法）/ `both` |
| `PIKPAK_CAPTCHA_REDIRECT_URI` | `<站点>/captcha-callback` | 人工过校验后的回跳地址，用于自动回填 captcha_token |
| `PIKPAK_PROXY` | 空 | 让上游请求走该代理，如 `socks5h://127.0.0.1:10808` / `http://127.0.0.1:7890`（大陆出口登录会被上游按地区拒） |

## 安全与免责

- 平台不存储任何账号数据；令牌只在浏览器本地。
- `/api/stream` 只放行 `mypikpak.com` / `pikpak.com` / `88cdn.com`，避免被当成开放代理（SSRF）。
- 本项目只做接口转发，未修改或破解任何上游能力；使用受 PikPak 服务条款及所在地区法规约束。
