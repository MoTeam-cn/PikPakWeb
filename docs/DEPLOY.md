# 部署与本地开发

## 0. 前置

- Node.js ≥ 20（本地与 EdgeOne 运行时一致；Cloudflare 走 V8，对 Node 无要求）
- 构建一次即可：`npm install` → `npm run sync:core` → `npm run build`

`npm run sync:core` 是必须的：`edge-core/` 是唯一真源，脚本会把它复制到
`functions/_lib/` 与 `cloud-functions/_lib/`，因为两个平台的构建器都不保证追踪跨目录相对引用。
脚本不删除旧文件，改完 `edge-core/` 重新执行一次即可。

## 1. 本地开发

```bash
npm install
npm run dev        # http://localhost:5180
```

### 大陆出口必须走代理才能登录

PikPak 对部分地区（如 CN）的登录请求直接返回 `invalid_grant: AccessProhibited`，
这与请求体写法无关。点「设置 → 环境诊断」可看到上游把你判定成哪个地区。

```powershell
# v2rayN / clash 的 10808 是 SOCKS5，必须写 socks5h://（h = 让代理侧解析 DNS）
$env:PIKPAK_PROXY="socks5h://127.0.0.1:10808"
npm run dev

# 自检：直连与代理各打一次上游，对比地区码
npm run proxy:check socks5h://127.0.0.1:10808
```

实测（本机，2026-12-11）：

| 出口 | IP | 上游判定 countryCode |
|---|---|---|
| 直连 | 171.221.38.122（成都电信） | **CN** |
| 经 10808 SOCKS5 | 216.36.89.7（Los Angeles） | **US** |

> ⚠️ 诊断 / 登录失败都会消耗上游频率配额，连点会收到 `409 aborted`（已映射为 `E_RATE_LIMITED`「请求过于频繁」），
> 等 1 分钟再试。
>
> ⚠️ 不要用 `undici` 的 `ProxyAgent`：它只支持 HTTP CONNECT，对 SOCKS5 端口会直接抛 `fetch failed`。
> 本项目改用 `socks-proxy-agent` / `https-proxy-agent` + `node:http(s)` 自实现 fetch
> （`edge-node/proxy-fetch.js`），支持 `socks5://` `socks5h://` `socks4://` `http://` `https://`，
> 只写端口时默认按 `socks5h://127.0.0.1:端口` 处理。

其他可用开关（也可写进环境变量）：

| 变量 | 作用 |
|---|---|
| `PIKPAK_MOCK` | `1` 时上游换成假数据（`scripts/mock-fetch.mjs`），用于无账号预览 UI；仅本地 dev 生效 |

| `PIKPAK_AUTH_MODE` | `legacy`（默认，与 PikPakWeb 请求体逐字段一致）/ `strict`（alist 形态，带 client_secret 与 device 绑定） |

生产环境部署到境外边缘节点（Cloudflare Pages / EdgeOne Makers）时，出网本身就在境外，无需代理。

### 上游要求人机校验（`E_CAPTCHA_REQUIRED`）怎么办

这是 PikPak 的反机器人闸门，按出口 IP 信誉触发，不是接口写错。流程已自动化：

1. 登录页报 `E_CAPTCHA_REQUIRED` 时会显示「打开人机校验页」；
2. 在新标签页过完腾讯验证码；
3. 页面按 `redirect_uri` 跳到本站 `/captcha-callback`，自动收下 `captcha_token` 存进 localStorage；
4. 回登录页，token 已自动填入，直接点登录。

> 回跳地址由**浏览器实际访问的 origin** 生成（dev 下取自请求的 Host 头，线上取真实 URL）。
> 改了 `vite.config.ts` 必须**重启** `npm run dev`，配置改动不会热更新 —— 否则你会看到回跳地址指向一个没人监听的端口。

回跳地址默认取当前站点 origin（`http://127.0.0.1:5180/captcha-callback` 或线上域名），
要固定成别的地址就设 `PIKPAK_CAPTCHA_REDIRECT_URI`。

`/api/*` 由 `webpack.config.cjs` 的 `setupMiddlewares`直接转给 `edge-core/pikpak-core.js`，与线上同一份代码。
改 `edge-core/` 里的文件会触发 dev server 重载（dev 中间件每次请求现 import）。

自检：

```bash
npm run typecheck      # vue-tsc
npm test               # 59 项断言（离线 11 + 核心真上游 25 + 适配层 10 + 秒传链接 13）
```

`npm test` 里有 2 项会真实请求 PikPak 上游（captcha init / signin / auth-token），
没网时会判失败，这是预期的。

## 2. EdgeOne Makers

目录约定（已就绪，无需改动）：

```
cloud-functions/api/[[default]].js   →  /api/*
```

部署：

```bash
npm run sync:core
npm run build
npx edgeone makers deploy -n pikpakweb
```

> `-n` 首次会创建 Makers 项目；已绑定项目后可以省略。也可以在 GitHub Actions 里用 `deploy.yml` 的 `edgeone-makers` 目标部署。

要点：

- 静态产物目录是 `dist/`（webpack 输出），平台按框架预设自动识别。
- 函数文件必须带扩展名（`.js`），catch-all 命名必须是 `[[default]].js`，否则会被当成静态文件、`/api/*` 静默回退到 `index.html`。
- 环境变量在 Makers 控制台配置；函数里通过 `context.env` 读取，不要用 `process.env`。
- 深度链接（直接打开 `/files`）如果 404，二选一：
  1. 在控制台开启 SPA 回退（把未知路径重写到 `/index.html`）；
  2. 构建时加 `VITE_ROUTER_MODE=hash`，改用 hash 路由，无需服务端配合。
- 本地也可用 `npx edgeone makers dev`（默认 8088 端口）验证「函数 + 静态」一起跑的效果。

## 3. Cloudflare Pages

目录约定（已就绪）：

```
functions/api/[[default]].js   →  /api/*
public/_redirects              →  SPA 回退规则（构建时复制到 dist/）
```

```bash
npm run sync:core
npm run build

# 首次：创建 Pages 项目（已存在会报错，可跳过）
npx wrangler pages project create pikpakweb --production-branch=main
npx wrangler pages deploy dist --project-name=pikpakweb
```

> 项目名不是 `pikpakweb` 时，把两条命令里的名字一起换掉；GitHub Actions 里用 `CLOUDFLARE_PAGES_PROJECT` 变量覆盖。

要点：

- Cloudflare 的构建器会用 esbuild 打包 `functions/` 下的 import，`_lib/` 副本因此可用。
- 环境变量在 Pages 项目的 Settings → Environment variables 里配，函数里读 `context.env`。
- `public/_redirects` 内容是 `/* /index.html 200`，保证 `/files` 这类深链能进 SPA。
- 若把 Functions 放在别的 path，改 `functions/api/[[default]].js` 的目录即可，核心代码不用动。

## 4. GitHub Actions 部署（推荐）

工作流：`.github/workflows/deploy.yml`，**手动触发**，一次只发一个目标，避免每次 push 都覆盖线上。

- 网页：仓库 **Actions → Deploy → Run workflow**，`target` 选 `cloudflare-pages` 或 `edgeone-makers`。
- 命令行：

```bash
gh workflow run deploy.yml -f target=cloudflare-pages
gh workflow run deploy.yml -f target=edgeone-makers
```

执行顺序：Checkout → Node 24 → `npm ci` → `npm run sync:core` → `npm run typecheck` →
Cloudflare 目标跑 `npm run build` 后发布；EdgeOne 目标交给 CLI 自行构建（`sync:core` 仍然先跑）。
Cloudflare 的 `main` 分支是生产部署，其他分支/手动运行是 preview。

### 4.1 Secrets（必须）

在 **Settings → Secrets and variables → Actions → Secrets** 配置：

| 目标 | Secret | 说明 |
|---|---|---|
| Cloudflare Pages | `CLOUDFLARE_API_TOKEN` | API Token，权限 **Account → Cloudflare Pages → Edit** |
| EdgeOne Makers | `EDGEONE_PAGES_API_TOKEN` | Makers 控制台创建的 API Token |

### 4.2 账号与项目名（Variables 或 Secrets）

在 **Settings → Secrets and variables → Actions** 的 **Variables** 或 **Secrets** 里配置都可以。工作流先读 Variables，再读 Secrets，最后用默认值。

| 名称 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 部署必填 | 无 | 账号 ID（Cloudflare 后台右侧栏，或 `wrangler whoami`） |
| `CLOUDFLARE_PAGES_PROJECT` | 可选 | `pikpakweb` | Pages 项目名；不存在时工作流会先调 API 创建，生产分支 `main` |
| `EDGEONE_PROJECT` | 可选 | `pikpakweb` | Makers 项目名，首次由 `edgeone makers deploy -n` 创建 |

Cloudflare 实际执行：

```bash
wrangler pages deploy dist --project-name=<项目名> --branch=<当前分支> \
  --commit-hash=<提交 SHA> --commit-dirty=true
```

EdgeOne 实际执行：

```bash
npm install -g edgeone@latest
EDGEONE_PAGES_API_TOKEN=... edgeone makers deploy -n <项目名> --json
```

> 工作流不跑 `npm test`（真上游调用需要网络且在 CI 里有配额风险），测试由 `ci.yml` 在 push / PR 时跑；
> 部署前确认 CI 是绿的即可。

默认 UA 形如 `PikPakWeb/0.1.0 (build <短 hash>)`。部署工作流把 `PIKPAK_BUILD_HASH=github.sha` 传给 `sync:core`，同步时写进 `functions/_lib/build-info.js` 与 `cloud-functions/_lib/build-info.js`；本地直接跑默认 `dev`。函数运行时也接受 `PIKPAK_BUILD_HASH` / `CF_PAGES_COMMIT_SHA` / `EDGEONE_COMMIT_SHA` 覆盖。

## 5. 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `/api/rpc` 返回 HTML | 函数文件没被识别（缺扩展名 / 命名不对） | 检查 `cloud-functions/api/[[default]].js` 是否存在且导出 `onRequest` |
| 部署后 `Cannot find module './_lib/pikpak-core.js'` | 忘了 `npm run sync:core` | 重新执行并重新部署 |
| 登录一直 `E_CAPTCHA` | 上游对边缘机房 IP 的人机校验更严 | 换区域 / 降低频率 / 让用户稍后重试 |
| 视频拖动进度条失效 | 直链代理没转发 `Range` | 确认请求走的是 `/api/stream` 且上游返回 `accept-ranges` |
| 缩略图 403 | 直连了 `static.mypikpak.com` | 前端已自动替换为 `backstage-img-ssl.a.88cdn.com` |
| 令牌过期被踢 | 刷新失败 | 前端会清空会话并跳登录页；检查 `refresh_token` 是否被上游吊销 |
