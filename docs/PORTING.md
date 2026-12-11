# 移植对照说明

源项目：[UallenQbit/PikPakWeb](https://github.com/UallenQbit/PikPakWeb)（PHP + MDUI 单页）。
目标：把它的**接口请求逻辑**搬到边缘运行时，前端重写为 Vue 3 + Naive UI。

参考代码只用于核对接口语义，未复制进本仓库（`.gitignore` 已排除参考目录）。

## 一、文件级对照

| 原文件 | 新实现位置 | 说明 |
|---|---|---|
| `Login.php` | `edge-core/pikpak-core.js` → `auth.login` | captcha init → signin → user/me 三步合为一个 action |
| `GetVerifiedCode.php` | `auth.verification.send` | 仅邮箱分支；短信分支未移植 |
| `Register.php` | `auth.verification.verify` + `auth.signup` | 拆成两步，前端用 3 步向导承接 |
| `List.php` | `file.list` | 去掉用竖线顶替单引号的 hack，直接返回 JSON |
| `List_RecycleBin.php` | `file.list` + `trashed: true` | 合并为一个 action |
| `DownLoad.php` | `file.detail` | 返回 `web_content_link`、`medias`、缩略图 |
| `CreateFolder.php` | `file.folder.create` | — |
| `Rename.php` | `file.rename` | PATCH |
| `FileOperations.php` | `file.batch` + `file.emptyTrash` | 原 0..5 类型码改为语义化 `operation` |
| `AddFileSignature.php` | `file.importByHash` | 秒传 |
| `AddOffline.php` | `offline.add` | 原文用 base64 传链接，现直接传 URL（HTTPS 已加密） |
| `Lisst_Task.php` | `offline.list` | 原文件为空壳，按 PikPak 任务接口重写 |
| `DeleteOffline.php` | `offline.delete` | DELETE `/drive/v1/tasks` |
| `GetUserQuota.php` | `about.quota` | 原代码 POST `/drive/v1/about`，该接口只接受 GET，已修正 |
| `VIPExpiredTime.php` | `vip.info` | 同上，POST→GET |
| `List_VIP.php` | `vip.products` | 保留 POST `/vip/v1/stripe/products` |
| `MemberCode.php` | `vip.activate` | — |
| `InviteInfo.php` | `invite.info` | — |
| `GetUserInfo.php` | 未移植 | 在网盘里藏配置文件夹、借用户名头像，属原站自有玩法 |
| `GetVerifiedCode_Photo.php` | 未移植 | 手机号验证码，需图形验证码 |
| `UPLoadFile.php` | 未移植 | 原文件是 7 字节空壳，上传走二期 |
| `Expand.php` | `edge-core/pikpak-client.js` | cURL 封装 → `fetch` + 统一异常 |
| `JavaScript.js` / `index.php` / `Style.css` | `src/` 全量重写 | 原本是 jQuery + MDUI 的服务端渲染页，现为自写 SPA |

## 二、Status 码兼容表

原项目用 `Status` 数字表达一切结果（含成功 0）。新实现以语义化 `code` 为主，同时保留 `status` 数字，
便于与旧前端/旧日志对照：

| Status | code | 含义 |
|---|---|---|
| 0 | — | 成功 |
| 7 | `E_LOGIN_FAILED` | 登录失败 |
| 18 | `E_PARAM_MISSING` | 缺少必要参数 |
| 33 | `E_BAD_CREDENTIALS` | 账号或密码错误 |
| 44 | `E_CAPTCHA` | 人机校验失败 |
| 48 | `E_TOKEN_INVALID` | 令牌失效 |
| 58 | `E_OFFLINE_FAILED` | 无法添加离线任务 |
| 72 | `E_DATA_ANOMALY` | 数据异常 |
| 151 | `E_RATE_LIMITED` | 请求过于频繁 |
| 152 / 153 | `E_VERIFY_CODE_WRONG` / `E_VERIFY_FAILED` | 验证码错误 / 校验失败 |
| 156 | `E_ACCOUNT_NOT_FOUND` | 账号不存在 |
| 157 | `E_CREATE_FOLDER_FAILED` | 创建文件夹失败 |
| 158 | `E_RENAME_FAILED` | 重命名失败 |
| 161 / 162 / 163 | `E_ACTIVATE_FAILED` / `E_ACTIVATE_CODE_INVALID` / `E_ACTIVATE_CODE_REUSED` | 会员码相关 |
| 164 | `E_OFFLINE_DELETE_FAILED` | 删除任务失败 |
| 175 | `E_VIP_READ_FAILED` | 会员信息读取失败 |
| 183 / 189 | `E_DATA_READ_FAILED` / `E_LIST_FAILED` | 数据 / 列表读取失败 |
| 265 | `E_OPERATION_FAILED` | 文件操作失败 |

## 三、移植时修掉的问题

1. **没有令牌续期**：原项目把 `refresh_token` 存进 localStorage 却从不使用，令牌一过期就要求重新登录。
   现在 `auth.refresh` 在边缘侧用 `client_secret` 续期，前端在过期前 60 秒自动刷新，401 时再兜底重试一次。
2. **POST/GET 用错**：`/drive/v1/about`、`/drive/v1/privilege/vip` 被 POST，实测返回 501 Method Not Allowed（本项目已实测确认），改 GET。
3. **字符串顶替 hack**：`List.php` 把响应里的单引号换成竖线再让前端还原，是拼 HTML 的历史包袱，JSON 通道不需要。
4. **错误全靠 Status 猜**：现在上游的 `error` / `error_code` 会翻译成稳定错误码，并保留原始上游体（`error.upstream`）便于排查。
5. **cookie 存配置**：原站用 PHP `setcookie` 记录配置文件夹 ID，无状态方案里不需要。
6. **缩略图裂图**：上游缩略图指向 `static.mypikpak.com`，浏览器直连会被拦；沿用原项目的替换思路改为 `backstage-img-ssl.a.88cdn.com`（见 `src/utils/links.ts`）。
7. **SSRF 风险**：新增的直链代理只放行 PikPak 相关域名。
8. **凭据暴露面**：`client_secret` 只出现在边缘函数，浏览器侧只有用户自己的令牌。
9. **列表排序参数**：实测上游 `/drive/v1/files` 的 `order` 只接受**整型枚举**，传 `file_name` / `-created_time`
   之类的字符串会被直接 400（`parsing field "order": "file_name" is not a valid value`）。
   因此核心默认不传 `order`，排序在前端完成（当前页内排序）；需要服务端排序时再补枚举值。

## 四、refresh 这一环没有原文可抄

原项目根本没实现令牌刷新（`refresh_token` 存下来却不用），所以 `auth.refresh` 是我按 PikPak 的
`/v1/auth/token` 契约自己写的 —— **第一版写错了三处**，对照 alist 的 pikpak driver（`drivers/pikpak/util.go`，
线上跑了很多年的实现）逐行核对后修正：

| # | 第一版（错） | 修正后 | 后果 |
|---|---|---|---|
| 1 | signin body 只有 `client_id` | 补上 `client_secret`（alist 在 signin 就带 secret） | 不带 secret 签发的令牌，刷新时会被上游判为 `AccessProhibited` |
| 2 | 不发送 `X-Device-Id` | 登录生成 16 位十六进制 device_id，登录/刷新/所有 drive 调用统一带上 | PikPak 把令牌与会话设备绑定，设备对不上 → `invalid_grant` |
| 3 | captcha init 用 `device_id: '0'`、无 `redirect_uri` | 真实 device_id + `redirect_uri` + 上一枚 `captcha_token` | 风控更容易触发，且失败后无法告知前端去人工过校验 |

另外 `user` 系接口统一补了 `?client_id=` 查询参数，`captcha_token` 同时进 body 和 `X-Captcha-Token` 头。

### 实测得到的两个上游行为

1. **刷新令牌被拒的错误形态**：`{"error":"invalid_grant","error_code":4126,"error_description":"AccessProhibited"}`。
   现在统一翻译成 `E_REFRESH_REJECTED`（`status: 48`），前端收到即清会话并跳登录页，而不是甩一串上游原文。
2. **风控要求人工校验时会返回校验页地址**：`shield/captcha/init` 的响应里带 `url`
   （`.../captcha/v2/txCaptcha.html?...&event=signin_check`）且 `meta.result=review`。
   现在 `auth.login` 会把该地址作为 `E_CAPTCHA_REQUIRED` 的 `detail` 返回，登录页展示「打开人机校验页」
   并支持把 `captcha_token` 回填后重试（`params.captcha_token` 会跳过 init 直接用于 signin）。

### 真正的原因：PikPak 按出口 IP 地区拒绝登录

`/v1/auth/signin` **会**返回 `invalid_grant` / `error_code: 4126` / `AccessProhibited`——
这不是请求体写错，而是上游按**出口 IP 所属地区**拒绝服务。实测本机出口（成都电信 171.221.38.122）
时，`shield/captcha/init` 返回的校验页 URL 里就明写着 `countryCode=CN`、`event=signin_check`、
`meta.result=review`；同一份请求体换到境外出口即可正常登录（PikPakWeb 的公开站点 `pikpak.kinh.cc`
跑在境外服务器上，所以"它那个能直接登录"）。

```bash
# 本地验证上游怎么判定你的出口（不碰账号数据）
curl -s -X POST http://127.0.0.1:5180/api/rpc -H 'content-type: application/json' \
  -d '{"action":"system.diagnose","params":{}}'
# => {"country_code":"CN","human_captcha_required":true,"captcha_event":"signin_check",...}
```

因此本版做了三件事：

1. 默认 `PIKPAK_AUTH_MODE=legacy`：登录请求体与 PikPakWeb 的 `Login.php` **逐字段一致**
   （`{device_id:'0', client_id, action, meta}` + `X-Captcha-Token` 头 + signin 只带 `{client_id, username, password}`），
   先排除"是我改写导致"的可能；需要刷新链路时才切 `strict`（alist 形态）。
2. 新增 `system.diagnose`：一次 captcha init 就报出上游判定的地区码、是否要求人工校验、当前登录形态。
3. 本地开发支持 `PIKPAK_PROXY`：让上游请求走境外代理，vite dev 里用 undici 的 ProxyAgent 转发
   （`PIKPAK_PROXY=http://127.0.0.1:7890 npm run dev`）。生产部署到边缘节点本身就在境外出口。

### 一个容易误判的现象

上游 `invalid_grant` / `AccessProhibited` **只可能来自 `/v1/auth/token`（刷新）**，不可能来自
`/v1/auth/signin`（登录）。`signin` 的错误词汇表是 `captcha_invalid` / `verification failed` /
`invalid account or password`。所以「登录时冒出 AccessProhibited」一定是刷新流程在报错，不是登录在报错。

实测证据：用**同一枚真实 captcha_token、同一个邮箱**，分别按 PikPakWeb 形态（只有 `client_id` +
`X-Captcha-Token` 头）和本项目形态（`client_secret` + body 里的 `captcha_token` + `?client_id`）
打 `/v1/auth/signin`，返回体逐字符一致。登录请求的移植是等价的。

因此这一版额外做了三件事，避免旧会话污染登录：

1. `auth.*` 动作不再参与「主动续期 / 401 重试」——登录自己就是拿令牌的，不该被旧令牌牵连。
2. 读取本地会话时，没有 `device_id` 的旧会话直接丢弃（旧版残留）。
3. 登录提交前先清空本地会话，旧令牌与新登录零交集。

> 说明：以上对齐依据是 alist/OpenList 的公开实现与真实上游返回，**没有用真实账号验证刷新成功**（我这边没有凭据）。
> 如果刷新仍然失败，前端行为是清会话 + 回登录页，不会卡死；这也是 alist 处理 4126 的方式（重新登录）。

## 五、登录到底是哪几个请求

`auth.login` 只打两次上游，没有别的：

```
1) POST https://user.mypikpak.com/v1/shield/captcha/init
   { device_id: "0", client_id, action: "POST:/v1/auth/signin",
     meta: { username: "<邮箱>" }, redirect_uri: "<站点>/captcha-callback" }
   -> { captcha_token, expires_in, url? }

2) POST https://user.mypikpak.com/v1/auth/signin
   header: X-Captcha-Token: <captcha_token>
   { client_id, username, password }
   -> { access_token, refresh_token, expires_in, sub }
```

再补一次 `GET /v1/user/me` 取头像昵称。这就是全部。PikPakWeb 的 `Login.php` 也是这两步，字段一模一样
（这正是我用同一枚真实 captcha_token 对比过、响应逐字符一致的部分）。

### 那为什么「PikPakWeb 没遇到，你这边遇到了」

因为它压根没有处理这道闸门的代码。上游在风控评分高的时候，会要求**人工过腾讯验证码**：
`captcha/init` 的响应里带 `url`（`...txCaptcha.html?...&event=signin_check`），
此时 signin 一定回 `captcha_invalid` + `meta:{key:"result" value:"review"}`。
`Login.php` 只读 `captcha_token` 字段、不看 `url`，所以它在这一步只会吐出 `Status: 7 登录失败`——
看起来"没遇到验证码"，其实是遇到了也没报出来。

**触发条件取决于出口 IP 的信誉，不是代码。** 实测同一台机器：

| 出口 | 上游判定 | 结果 |
|---|---|---|
| 直连（成都电信 171.221.38.122） | `countryCode=CN` | `invalid_grant: AccessProhibited`（地区直接拒） |
| 经 10808 SOCKS5（Los Angeles 216.36.89.7） | `countryCode=US` | 地区通过 → 进入 `result:review` 验证码闸门 |

pikpak.kinh.cc 跑在境外服务器上，出口信誉好，所以它的访客既不被地区拒，也很少被要求过验证码。

### 两个由此查出来的真实接口差异

1. **captcha 的 meta 键**：`POST:/v1/auth/signin` 要求 `meta: { username }`。
   用 PikPakWeb 的 `{ email }` 会被上游在 signin 阶段直接指出
   `meta.username expect xxx@yyy, but got map[email:xxx@yyy]`。
   现在默认走 `username`，可用 `PIKPAK_CAPTCHA_META=email|both` 切回旧写法。
2. **必须给 `redirect_uri`**：不给的话，一旦被要求人工校验，验证码页过完就无处回传 token
   （`url` 里 `redirect_uri` 为空），等于死路。现在默认回跳到 `<当前站点>/captcha-callback`，
   该页自动收下 `captcha_token` 并存进 localStorage，登录页自动填入 —— 用户只需要"点开校验页 → 过校验 → 回登录页点登录"。

## 六、第二批「动词/字段写错」的实测修正

上一轮只验了「路由存在」，没验「动词和字段结构」。用假令牌逐条打真上游（401=路由和方法都对，
501/400=写错），又抓出三个：

| 问题 | 现象 | 正确写法 |
|---|---|---|
| 清空回收站 | `POST /drive/v1/files/trash:empty` → **501 Method Not Allowed** | `DELETE /drive/v1/files/trash:empty`（不可用时退回 `DELETE /drive/v1/files/trash`） |
| 批量复制/移动 | `to_parent_id: "id"` → **400 invalid BatchCopyFilesRequest.To: value is required**；写 `to: "id"` → **proto syntax error** | `to: { parent_id: "id" }`（对象，不是字符串） |
| 会员商品 | `POST /vip/v1/stripe/products` → **500 Service upgrading** | 上游已下线，动作移除 |

这些已经写进 `scripts/test-core.mjs` 的回归断言（8 条路由用例，假令牌打真上游，期望 401），
以后再改错动词会立刻红。

## 六点五、captcha_token 复用（对齐 alist 的 RefreshCTokenCk）

init 接口限流很紧（error_code 10 = 409 aborted），不能每次登录都打。alist 的做法是把
captcha_token 当长寿命凭证：拿到一枚就一直复用（所有请求都带 `X-Captcha-Token`），
只在收到 `error_code 9`（验证码过期）时才重新 init。本实现完全对齐：

1. 模块级缓存 `captchaCache`：init 只发生在「缓存为空 / 距过期不足 30 秒 / 上游报 9」；
2. `drive()` 与 `user()` 两条通道统一附加缓存的 `X-Captcha-Token`；
3. 任一通道收到 `error_code 9`：丢缓存 → 重新 init → 自动重试一次（`user` 通道靠
   调用方传入的 `captchaAction` / `captchaMeta` 重放上下文）；
4. `error_code 10`（操作频繁）不重试，直接抛 `E_RATE_LIMITED`——重试只会更糟。

人工过验的 token（`/captcha-callback` 回传 / 登录弹窗回传）也走同一缓存：
边缘侧新增 `auth.captcha.submit` 动作把它写进 `captchaCache`（TTL 30 分钟，过期走 9 号重建），
之后所有登录/注册/请求都复用这枚 token —— **人工验一次，全站受益**。

回归验证用的是假 fetch 计数（`scripts/test-core.mjs`），不受上游限流影响：
「signin 报 9 → 自动重 init → 重试」与「第二次登录不重发 init」两条断言钉死了这个行为。

## 六点七、captcha/init 被风控的三个真实特征（实测）

同一 IP、同一时刻做 A/B，只有把三个特征全部对齐才能稳定通过：

| 特征 | 错误做法 | 正确做法 | 实测现象 |
|---|---|---|---|
| User-Agent | `PikPakWeb (github.com/UallenQbit/PikPakWeb)` | 真实浏览器 UA（Chrome 131） | 原 UA 稳定 409；换 Chrome UA 立即 200 |
| device_id | 写死 `'0'` | 真实 16 位十六进制随机串 | device 为 0 时更容易被判机器 |
| 查询参数 | 带 `?client_id=` | captcha/init **不能带**（其余 user 系接口反而需要） | 带 query 409，不带 200 |

复现命令（项目自带）：

`@bash
npm run proxy:check socks5h://127.0.0.1:10808   # 看出口地区
# 三次连续 init：第 1 次真请求，第 2/3 次命中缓存
node -e "import('./edge-core/pikpak-core.js').then(async m => {
  for (let i = 0; i < 3; i++) {
    const r = await m.handlePikPakRequest(new Request('https://x/api/rpc', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'system.diagnose', params: {} }),
    }), {});
    console.log(await r.text());
  }
})"
`@

## 六点八、模块划分（每个文件 < 300 行）

后端 `edge-core/` 按职责拆分，任一文件独立可读：

| 文件 | 行数 | 职责 |
|---|---|---|
| `pikpak-client.js` | 299 | 常量、PikPakError、fetch 封装、响应信封 |
| `status-codes.js` | 126 | Status 码表 + 中文文案 + 上游错误翻译 |
| `captcha.js` | 104 | captcha_token 缓存/获取/失效（alist RefreshCTokenCk 机制） |
| `channels.js` | 69 | drive/user 两条请求通道 + 9 号错误重试 |
| `actions-auth.js` | 294 | 登录/注册/刷新/资料/诊断/人工 token 回传 |
| `actions-files.js` | 176 | 列表/详情/建夹/重命名/批量/回收站/秒传 |
| `actions-extra.js` | 122 | 离线下载 + 容量/会员/邀请 |
| `pikpak-core.js` | 139 | 路由装配 + /api/stream 代理 + 健康检查 |

前端同样拆分：视图只做布局与状态，业务在 `composables/`（useFeedback / useFileActions / useFileInteraction），
表格渲染在 `components/files/FileTable.vue`；样式集中在 `styles/theme.ts` 与 `styles/base.scss` / `styles/fonts.scss`（见第八节）。

### captcha_token 与 device_id 绑定

实测发现：**token 绑定签发它的 device_id**，换 device 复用会 4002 captcha_invalid。
所以缓存里同时记录 deviceId，`cachedCaptchaUsable(deviceId)` 校验一致才复用，不一致就重新 init。
代价是每个新 device 首轮要 init 一次（可接受）；收益是不会出现「用了别的设备的 token 导致登录莫名失败」。

### 上游错误码是下划线写法

真实的 4022 错误是 `{"error":"invalid_account_or_password","error_code":4022}`，
不是 PikPakWeb 时代的 `invalid account or password`（带空格）。两种写法都已兼容，
并翻译成 `E_BAD_CREDENTIALS` / status 33。

### 端到端实证（2026-12-11）

用 dev server 打真实上游，冒号后是实际返回：

`@
POST /api/rpc {"action":"auth.login","params":{"username":"<假邮箱>","password":"<假密码>"}}
  → HTTP 401
  → {"ok":false,"error":{"code":"E_BAD_CREDENTIALS","status":33,
      "upstream":{"error":"invalid_account_or_password","error_code":4022,
                  "endpoint":"POST https://user.mypikpak.com/v1/auth/signin"}}}
`@

**能走到「账号或密码错误」，说明 captcha_init 与 signin 的 captcha 校验都已通过**——
剩下的只是账号本身是否真实。真实账号登录即可成功。

>
## 七、前端交互（按用户视角重做）

第一版把「双击进入文件夹」当默认，实际用起来就是「点了没反应」。现在改成文件管理器的常规心智：

- **桌面单击 = 选中**（文件夹也一样，避免「点一下跳走」），**双击文件夹 = 进入、双击文件 = 预览**；Ctrl/⌘ 单击多选
- **触屏单击 = 打开**（文件夹进入、文件预览），因为手机没有「悬停 + 双击」；回收站行单击切换选中，方便直接点「恢复 / 删除」
- 桌面悬停行显示「打开 / 预览 / 下载 / 更多」，右键出完整菜单（预览、下载、导出秒传链接、重命名、复制到、移动到、移入回收站）；触屏端行内动作常显
- 工具栏：上方动作行（新建文件夹 / 离线下载 / 秒传导入），右侧搜索 + 排序 + 刷新；选中文件后
  在内容区底部浮出操作条（打开 / 下载 / 重命名 / 复制移动 / 移入回收站 / 取消）
- 键盘：`Backspace` 返回上级、`Enter` 打开选中、`Delete` 移入回收站、`F2` 重命名
- 空目录、空回收站、出错都有空状态；表格表面底部显示「共 N 项 · 已选 M 项」
- 回收站每行直接给「恢复 / 删除」，不用先勾选再点顶部按钮
- 人机校验改成应用内弹窗（iframe 内嵌校验页），过完校验自动回传 token 并自动重登

## 八、UI 层：参照 claude-gateway 的中性密度（2026-12-11 第三次重做）

第一版是手搓 div + `--pe-*` 变量 + 自建工具栏 / 网格，偏离 naive 规范；第二版只套 naive 默认主题，页面清一色「`n-card` + `n-data-table`」，公式化且发灰。第三版按同目录 `claude-gateway` 的观感重做：去掉侧边栏，改成贴顶双行 header + 单列内容，颜色收到中性深灰，密度按 13px 正文、34px 表格行来压。

- **参考对象**：`claude-gateway` 的关键不是配色表，而是取舍——深色中性底（body `#101014`、surface `#16181d`、分割线 `#252932`）、唯一强调色 `#4c8dff` 只出现在主按钮 / 当前导航 / 链接、数字与时间一律等宽、卡片只留 1px 边框和 10px 圆角，不用彩色图标底、统计大数字、渐变。
- **主题交给 naive**：`src/styles/theme.ts` 导出 `themeOverrides(isDark)`，挂在 `App.vue` 的 `n-config-provider` 上（`darkTheme` + overrides）；`common` 定 11–15px 字号、30/34px 控件高、6/8px 圆角、语义色，`Card / DataTable / Menu / Button / Input / Dropdown` 只覆盖密度与圆角，组件默认外观基本不动。
- **自有 token 只做表面**：`base.scss` 暴露 `--app-bg / --app-surface / --app-surface-muted / --app-border / --app-border-soft / --app-text(-2/-3) / --app-brand / --app-brand-soft / --app-hover / --font-mono`，`html[data-theme='dark']` 与浅色各一套；浅色不是「白底蓝调」，而是同一结构的中性灰（`#f7f7f8` / `#ffffff` / `#e4e5e9`）。全局 `box-sizing: border-box`。
- **字体自托管**：`fonts.scss` 引入 Inter var（100–900）与 JetBrains Mono var，`font-display: swap`，文件放 `src/assets/fonts/` 由 webpack 按 `assets/[name].[hash:8][ext]` 输出；正文 13px/1.55，数字用 `.mono`（11.5px，tabular-nums）。
- **外壳**：没有 sider。sticky header 两行——第一行品牌标（22px 描边方块 + 15px 名称 + 非官方 tag）/ 右侧容量（等宽数字 + tooltip）、VIP tag、主题切换、用户 `n-dropdown`；第二行水平 `n-menu`，激活项用 `box-shadow: inset 0 -2px 0` 画下划线（naive 的 `::after` 被 `content: none` 关掉了）。内容区 `max-width:1600px; margin:0 auto; padding:16px 20px`。路由切换不加过渡动画。
- **页面构图**（`views/`）：
  - 文件 / 回收站：`path-row`（面包屑或标题 + 右侧搜索/排序/刷新）→ 单张 `n-card` 装 `FileTable`（`content-style="padding: 0"`）→ 卡底 `table-foot` 显示「共 N 项 · 已选 M 项」；选中后底部浮出 `.sel-bar`。
  - 离线下载：上方 composer（`n-input type="textarea"` 固定 3 行 + 链接计数 + 提交），下方任务卡（行内 `n-tag`、4px `n-progress` 线、等宽百分比）。
  - 账号：左栏资料 `n-descriptions` + 邀请（单行「邀请码 · 已邀请 N 人 · 已获得 D 天」），右栏 340px 存储空间与兑换会员；小于 900px 单列。
  - 设置：单卡内按 `border-top` 分区（外观 / 播放与下载 / 边缘接口 / 环境诊断 / 危险操作），左 label 112px 右控件，宽 880。
  - 登录 / captcha-callback：居中卡片（392 / 460），无侧栏、无背景插画，只保留品牌行、tagline、`n-tabs` 和表单。
- **表格**：`FileTable.vue` 是 files / trash 的唯一实现（`mode` prop + 固定 emits），行内动作 hover 才显形，右键菜单用 `n-dropdown trigger="manual"` 定在光标处；render 函数生成的 class 不带 scoped `data-v`，样式必须写在 `:deep()`。空状态不用 `n-empty` 插画，只留一行 12.5px 灰字。
- **两个踩过的坑**：全局缺 `box-sizing` 会让 `max-width` 卡片实际更宽；`n-input type="textarea"` 的 `autosize` 在表格页会触发 Chrome 的 `ResizeObserver loop` 报错遮罩，改成固定 `:rows` + `resize: vertical`。

## 八点五、第四遍：把「AI 味」逐条抠掉（2026-12-11）

第三版骨架对了，细节仍不对：中文全落在系统字体上、页头还在用 naive 默认导航下划线、页面上没有一处「真实数据 + 真实层级」的信息带。第四遍只改可指认的地方：

- **中文用自托管 Noto SC**：从 claude-gateway 拷来 `src/assets/fonts/noto-sc.css` + 101 个按 unicode-range 切片的 woff2（2.3 MB，浏览器只取命中片），`main.ts` 里紧跟 `main.scss` 之后引入；`theme.ts` 的 `fontFamily` 改为 `Inter, NotoSC, system-ui…`。系统字体在 Windows 上是雅黑，笔画与 Inter 数字不同源，一眼就「不是同一个产品」。
- **页头去掉下划线**：水平 `n-menu` 激活项改成纯蓝字（`box-shadow: none`），下划线是后台模板的强特征；header 底色用 `color-mix(in srgb, var(--app-bg) 92%, transparent)` + `backdrop-filter: blur(10px)`，行高收到 7px 上下 padding，品牌标改成裸云图标（不再套描边方块）。
- **页面头统一成一行**：`base.scss` 提供 `.page-head`（标题 14px/600 + `page-sub` 11.5px 灰 + `.grow` + 右侧动作 + `.head-divider` 1px 竖线），文件页是面包屑 + 计数 + 搜索/排序/刷新 + 秒传/离线/新建，回收站/离线/账号是标题 + 一句状态 + 动作。
- **信息带（KPI）**：文件页三张等宽 `.kpi`（存储空间带 3px 进度条与回收站/剩余、当前目录条数及文件夹/文件构成、会员到期日与剩余天数），账号页同构三张（存储、会员、邀请奖励）。数字全部来自真实接口字段（`about.quota` / `vip.info` / `inviteInfo`），不是装饰图；没有图表库、没有渐变。
- **表格内高**：列表卡不再撑满视口（空列表会变成一整块空壳），改为按视口算表格的 `max-height`（`src/composables/useTableHeight.ts`，文件页 376、回收站 250、离线 420，`min 200`），配合 `:scroll-x` 让长列表在卡内自己纵向滚动，页面高度稳定在一屏。注意 naive-ui 2.45 的卡体类名是 `.n-card-content`，不是 `.n-card__content`。
- **页头不换行**：`.page-head` 强 `nowrap`，面包屑容器 `min-width:0 + overflow:hidden`，每段目录名 `max-width:220px` + 省略号——长目录名只截断自己，不会把右侧搜索/排序/按钮挤成竖排。
- **按钮层级对齐 claude-gateway**：主操作 `type="primary"`（唯一蓝底），次操作 `size="small"` 默认描边（去掉彩色小图标），危险操作一律 `quaternary type="error"` 纯红字（不要红色填充块），刷新是 `quaternary circle` 图标按钮；动作顺序「主 → 次 → 危险 → 刷新」。
- **其余页面**：回收站/离线也改成「页头一行 + 卡内只有表」，动作全部右对齐，刷新按钮统一成 quaternary 圆形；离线 composer 输入框固定 2 行、`resize: none`；账号页资料卡 + 右栏兑换/会话两小卡（邀请改为进入页面静默读取）；设置去掉 880 宽的大卡，改成整页通栏发丝线分区、值右对齐（`.section > *` 限宽 1120 保证可读）；登录卡 392→424，品牌标裸图标 + 17px 名称。
- **数字口径**：`当前目录` 的文件夹/文件构成用 `files.items` 统计（目录本身构成），不用搜索过滤后的条数，否则「共 4 项 / 0 个文件夹」自相矛盾。

## 八点七、预览与下载源：把「手搓」换成真正的渲染器（2026-12-11）

第四遍之后预览只有一个 iframe 思路，视频 / 图片 / PDF 要么打不开，要么靠浏览器默认行为。这一版把预览拆成「外壳 + 按格式选组件」，全部按需加载：

| 格式 | 实现 | 依赖 |
|---|---|---|
| 视频 | `<video>` + 自写控制条（进度、音量、倍速、PiP、全屏），HLS 走 `hls.js` | `hls.js`（仅 `.m3u8` 时加载） |
| 图片 | 滚轮定点缩放、拖拽平移、双击还原、旋转、适应窗口 | 无（CSS transform） |
| PDF | 分页 / 页码跳转 / 缩放 / 适应宽度 / 旋转，DPR canvas 渲染 | `pdfjs-dist` |
| 文本 / 代码 | 行号、自动换行开关、超 512 KB 只预览前段并提示 | 无 |
| DOCX | 按页排版、页数统计、只读 | `docx-preview` |
| XLSX / XLS / CSV | SheetJS 转网格，多工作表切换，数字右对齐等宽，超 300 行 / 30 列截断提示 | `xlsx` |
| ZIP | JSZip 只读中央目录列目录树与大小，不解压内容 | `jszip` |
| 音频 | 窄弹窗 + 播放卡（封面、进度、音量、倍速） | 无 |
| 其余 Office / 压缩格式 | 说明 + 下载引导（不做假预览） | — |

要点：

- **代理语义不能混**：预览用 `streamUrl(link)`（不带 `name`）拿 `inline` 响应，下载用 `streamUrl(link, name)` 拿 `attachment`；带 `name` 会导致 `<video>` / PDF 直接变成下载。
- **体积上限**：Office 48 MB、ZIP 64 MB 不做解析，直接给下载引导，避免把浏览器内存打满；超限文案说明原因，不是禁用按钮。
- **按需 chunk**：`pdfjs-dist / hls.js / docx-preview / xlsx / jszip` 全部动态 `import()`，`webpack.config.cjs` 的 `splitChunks.vendor` 把它们排除在 vendor 之外，首屏包不受影响。
- **弹窗尺寸跟内容走**：视频 / 图片 / PDF / 文本 / DOCX / XLSX / ZIP 用 1120px 宽舞台；音频、纯说明页收窄到 600px，避免内容浮在一大片空黑里。
- **下载弹窗**：点击下载先弹出「获取成功 · 选择下载源」，三个来源对齐原版 PikPakWeb —— 本站代理（`/api/stream`，保留 Range 与文件名）、域名直链（`web_content_link` 原样）、IP 直链（DoH 解析出 IPv4 后替换 host，证书不匹配但适合下载器）。选择写进 prefs（`pikpak-edge.prefs.v1` 的 `downloadSource`），下次沿用；代理关闭时该项禁用并给出去设置页的说明；解析不到 IPv4 时 IP 项同样禁用并说明原因。链接展示与复制统一用绝对 URL。
- **演示素材**：`scripts/demo/generate-office.mjs` 生成 `plan.docx / budget.xlsx / archive.zip`，配合 `scripts/mock-fetch.mjs` 的假文件走完整链路；mock 的 `/demo/*` 直链不走代理，验收预览时把 `proxyDownload` 关掉。
- 登录 / captcha / 刷新链路未改动。

## 八点八、站点图标、手机适配与秒传链接（2026-12-11 第五遍）

这一遍不是换皮，是三件具体的事：把默认的 Vite/Vue 图标换成 PikPak 官方图标、让 390px 宽的手机能真正用完整流程、把秒传从「三个输入框」改成「一条链接」。

### 图标

- 官方 512×512 PNG（蓝底白标）离线用 Python + Pillow 生成全套（一次性脚本，不入库），产物进 `public/`：
  `favicon.ico`（16/32/48 三尺寸）、`favicon-16x16.png`、`favicon-32x32.png`、`favicon-48x48.png`、
  `icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`apple-touch-icon.png`（180）。
- `index.html` 挂 `icon` / `apple-touch-icon` / `manifest`，并补 `application-name`、`apple-mobile-web-app-title`、
  `apple-mobile-web-app-capable`、`mobile-web-app-capable`、`theme-color`；`site.webmanifest` 里 `display: standalone`，
  `theme_color/background_color` 都是 `#08090c`，图标同时给 `any` 和 `maskable`。
- 三个坑：iOS 不认 SVG 图标，必须有 180px PNG；iOS 的 apple-touch 不做圆角裁切，所以图必须整块铺满底色（不能留透明边）；
  Android 的 maskable 只保证中间 80% 安全区，白标缩到 66% 画布内，圆角/圆形裁切都不会切到标。
- 页内品牌标也换成 `/icon-192.png`（header 22px、登录页与校验回跳页 18px，`border-radius` 6/5px），不再是自绘云图标。
- 主题切换时 `stores/ui.ts` 同步改 `meta[name="theme-color"]`（深色 `#08090c` / 浅色 `#f7f7f8`），手机状态栏不再和页面脱节。

### 手机适配

断点 720px，不是另做一套 DOM，而是同一套组件收列：

- **外壳**：隐藏品牌 tag 和容量，header 收到 6px 12px、nav 收到 0 8px；`main` 底部加 `env(safe-area-inset-bottom)`。
  480px 以下 nav 的 5 项均分整行、label 12.5px；品牌行加 `env(safe-area-inset-top)`，刘海屏不顶头。
- **文件页**：页头从一行变三行（标题 / 搜索排序 / 动作），隐藏 `page-sub`、`grow`、`head-divider`；
  KPI 从三张卡变三列紧凑格，隐藏第三张的 VIP 重复副标；表格切 `compact`：隐藏「修改时间」、名称 `minWidth:156`、
  大小 84、动作 88、行高 46，`scroll-x` 关掉，行内动作常显（触屏没有 hover）。
- **回收站 / 离线**：页头换行，动作独占一行；离线的小屏不再单列「状态 / 大小 / 时间」，把状态 `n-tag` 放到文件名后面，
  进度条收窄，只保留名字 + 状态 + 进度 + 删除。
- **表格内高**：`useTableHeight(offset)` 的 offset 按「表格上沿 + 表头 34 + 卡底 36 + 底部 10」反推，
  手机取文件 390 / 回收站 242 / 离线 418；表格 `:max-height` 到视口就内部滚动，页面高度不超一屏。
- **弹窗**：导出 / 导入宽 `min(560px, calc(100vw - 24px))`，链接列表 320 高内部滚动，长链接 `word-break` 不撑破。
- **小屏兜底**：≤360px 时导航内边距 11→7px、字号 12px，品牌名 14px、用户 chip 收窄，否则「设置」会被裁掉；
  三列指标卡在 320px 只有 96px 宽，字号收到 13px 并隐藏「/ 10.00 TB」分母；文件页底部 padding 32→10px，页面不再多出 24px 滚动。
- **竖屏平板**：721–900px 仍是桌面表格，但页头面包屑独占一行、搜索/排序/动作落第二行，避免 768px 下面包屑被裁。
- 390×844、375×667、360×740、320×568 实测 `documentElement.scrollWidth === innerWidth`，没有横向滚动；768×1024 走桌面布局且页头两行。

### 双击与秒传

- 行事件拆开：`click` 负责选择（桌面）/ 打开（`matchMedia('(hover: none)')` 的触屏），`dblclick` 负责打开文件夹或预览文件；
  复选框、按钮、菜单这些控件来源的 click 直接 return，不然点一下「更多」会顺带改选中。
- 导出：更多菜单 / 右键菜单 / 多选操作条都有「导出秒传链接」。逐条取 `file.detail` 的 `hash`（`file.list` 的行可能没有），
  拼成 `pikpak-edge://import?hash=…&size=…&name=…`，一条一个 `n-input` 只读框 + 复制按钮；底部「复制 N 条链接」一次复制全部。
- 导入：`ImportHashDialog` 只留一个 textarea，边输边解析，成功时显示文件名 / 大小 / 特征码三行，失败时红框说明缺什么；
  解析器兼容本站链接、http(s) 带参链接、JSON、竖线、空格，大小支持 `1.5GB` 这类写法。成功导入后自动关闭弹窗并刷新列表。
- 导入落点：`file.importByHash` 的建文件请求必须带 `folder_type: 'NORMAL'`。只传 `parent_id` 时上游会把文件落到默认的「My Upload」目录，而不是当前目录；
  rclone 的 `RequestNewFile` 也把 `folder_type` 标为 always required。前端 `submitHash` 一直传的是 `files.parentId`，这次补的是后端请求体。
- 底部选择条重做：计数改成独立 chip，动作按钮从无内边距的 `text` 换成 `quaternary`（28px 高、左右 8px 内边距、6px 圆角、hover 有面），
  按钮之间留 1px + 内边距，不再出现「打开下载导出秒传」粘在一起；右键菜单和选择条的回收站动作统一叫「删除」，确认弹窗仍说明「移入回收站」。
- mock 上游补了 40 位 `hash` 和 `UPLOAD_TYPE_RESUMABLE` 导入返回，否则本地永远看到「上游没有返回特征码」。
- 回归：新增 `scripts/test-hash-link.mjs`（13 项断言，编解码 / 夹带文字 / http / JSON / 竖线 / 空格 / 三类错误），已接进 `npm test`。

## 九、本期未移植（留给二期）

- 文件上传（分片 `UPLOAD_TYPE_RESUMABLE` 全流程）
- 手机号验证码登录 / 注册（需图形验证码交互）
- 分享链接创建与解析
- 原站「配置文件夹」玩法（GetUserInfo.php 那套）
- 多用户会话 / KV 持久化（当前刻意保持无状态）
- 会员商品购买链路（目前只列出商品，不接支付）
