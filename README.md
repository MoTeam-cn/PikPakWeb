# PikPak Edge

第三方 PikPak 网页客户端，可部署到 Cloudflare Pages 或 EdgeOne Makers。

接口逻辑移植自 [PikPakWeb](https://github.com/UallenQbit/PikPakWeb)，前端用 Vue 3 + TypeScript 重写，后端是运行在边缘函数里的 Web 标准实现，不需要 Node 服务、数据库或对象存储。

| 登录 | 文件列表 |
| --- | --- |
| ![登录页面](docs/screenshots/login.png) | ![文件列表](docs/screenshots/files.png) |

| 秒传导入 | 批量操作 |
| --- | --- |
| ![秒传导入](docs/screenshots/import.png) | ![批量选择](docs/screenshots/selection.png) |

## 功能

- 登录 / 注册，内置人机校验
- 文件浏览、下载、批量操作、回收站
- 视频、音频、图片、PDF、Office 文档、文本、ZIP 在线预览
- 离线下载
- 批量发送到 Gopeed / aria2 / Motrix：可切换「发送队列」（按下载器并发补位，最多 5 个槽位）或直接发送全部（交给下载器排队）；发送前自动清掉后缀尾部附加的 LTX 噪声（如 `影片.mp4 ltx` → `影片.mp4`，大小写不敏感），并按实际扩展名筛选；可按文件名屏蔽词剔除，并自动识别文件名中的域名（如 `x u u 6 2 . c o m.mp4`、`…uuc82.com_2.mp4`）
- 按清单找回失效文件：文件页点「按清单找回」→「从剪贴板粘贴并查找」，一键读取 MoDL 失败页「导出失败文件」复制的整段清单，自动遍历网盘匹配同名文件（用路径与大小提示消歧，同名多份可改选），扫描范围默认跟随当前目录（在子文件夹里只扫该文件夹，根目录扫全盘），也可切换整个网盘或点「选择文件夹…」弹窗自选起点；确认后重新获取最新下载链接并交给批量发送面板；扫描当前/指定文件夹时，发送路径相对该扫描起点，不会把当前文件夹名重复当成一层目录；避免过期链接 403 后逐个手动重发
- 对比本机文件：文件页点「对比本机文件」→ 粘贴 MoDL 失败页「导出本机文件」生成的清单（`# MODL-LOCAL-FILES-V1`）或点「从剪贴板粘贴并对比」，递归扫描所选网盘范围后按归一化文件名（忽略大小写/空白，自动去掉或补上尾部 LTX，如网盘 `a.mp4 LTX` ↔ 本机 `a.mp4`）一一映射，列出「网盘有、本机没有」（完整路径与大小，默认全选，可直接重新取链并发送到 NAS）、「本机有、网盘没有」与 LTX 自动映射明细；两侧都会忽略隐藏文件、Thumbs.db、desktop.ini 和 .aria2 控制文件；扫描当前/指定文件夹时保存路径相对该文件夹，不再重复带当前文件夹名前缀
- 秒传链接导入 / 导出
- 存储空间、会员、邀请信息
- 桌面与手机自适应

## 本地运行

需要 Node 24。

```bash
npm install
npm run dev
```

打开 http://localhost:5180。

没有 PikPak 账号时，可以用 mock 数据看界面：

```bash
npm run dev:mock
```

账号密码随便填。

## 构建

```bash
npm run build
```

产物在 `dist/`。

## 部署

在 GitHub Actions 里手动运行 [Deploy](.github/workflows/deploy.yml)，`target` 选 `cloudflare-pages` 或 `edgeone-makers`。

Cloudflare Pages 需要：

- `CLOUDFLARE_API_TOKEN`（Account → Cloudflare Pages → Edit）
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_PAGES_PROJECT`（默认 `pikpakweb`）

EdgeOne Makers 需要：

- `EDGEONE_PAGES_API_TOKEN`
- `EDGEONE_PROJECT`（默认 `pikpakweb`）

这些值放在仓库的 Actions secrets 里即可。完整说明见 [docs/DEPLOY.md](docs/DEPLOY.md)。

## 文档

- [部署说明](docs/DEPLOY.md)
- [移植说明](docs/PORTING.md)

## 说明

本项目只做 PikPak 接口转发，不存储账号数据；令牌只保存在浏览器本地。使用受 PikPak 服务条款及所在地区法律约束。
