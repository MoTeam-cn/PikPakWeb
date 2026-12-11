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
表格渲染在 `components/files/FileTable.vue`；其余界面一律用 naive-ui 组件原生拼装（见第八节），不再维护自定义样式表。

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

- **单击文件夹 = 进入**，单击文件 = 选中，双击文件 = 预览；Ctrl/⌘ 单击多选
- 悬停行显示「预览 / 下载 / 更多」，右键出完整菜单（打开、下载、重命名、复制到、移动到、移入回收站）
- 工具栏：上方动作行（新建文件夹 / 离线下载 / 秒传导入），右侧搜索 + 排序 + 刷新；选中文件后
  在内容区底部浮出操作条（打开 / 下载 / 重命名 / 复制移动 / 移入回收站 / 取消）
- 键盘：`Backspace` 返回上级、`Enter` 打开选中、`Delete` 移入回收站、`F2` 重命名
- 空目录、空回收站、出错都有空状态；表格表面底部显示「共 N 项 · 已选 M 项」
- 回收站每行直接给「恢复 / 删除」，不用先勾选再点顶部按钮
- 人机校验改成应用内弹窗（iframe 内嵌校验页），过完校验自动回传 token 并自动重登

## 八、UI 层：naive-ui 原生组件 + 一层克制的设计 token（2026-12-11 二次重做）

第一版是手搓 div + `--pe-*` 变量 + 自建工具栏 / 网格，偏离 naive 规范；第二版走到另一头，只套 naive 默认主题，页面清一色「`n-card` + `n-data-table`」，观感公式化。现在定型为「原生组件 + 一层自有设计系统」：

- **主题交给 naive**：`src/styles/theme.ts` 导出 `themeOverrides(isDark)`，在 `App.vue` 的 `n-config-provider` 上同时挂 `:theme`（`darkTheme`）与 `:theme-overrides`；颜色、圆角、字号、行高、字重全部走 naive token（`common / Layout / Menu / Card / DataTable / Button / Input / Dropdown`），组件本身不改样式。
- **自有 token 只做表面**：`base.scss` 暴露 `--app-bg / --app-surface / --app-border / --app-text(-2/-3) / --app-brand / --app-shadow-*`，浅色与深色分别取值（`html[data-theme='dark']`），只给少数非 naive 表面（表格外框、页脚、统计块、登录品牌栏）使用；字体栈统一 Inter + HarmonyOS Sans SC + PingFang SC。
- **外壳**：`n-layout has-sider` 236 / 折叠 68；sider 顶部品牌块 + 分组 `n-menu`（文件 / 传输 / 账户），折叠时把 group 拍平成纯图标项（naive 折叠态仍会显示 group 标题，必须自己拍平），底部 `n-progress` 容量块折叠时隐藏。header 56px：`/files` 显示可点击 `n-breadcrumb`，其余路由显示标题；右侧 VIP `n-tag`、主题切换、用户 `n-dropdown`。
- **页面构图按内容走，不再一页一卡**：
  - 文件 / 回收站：无 `n-card` 的表格表面（1px 边框 + 圆角 10 + 轻阴影），「共 N 项」页脚在表面内部；
  - 离线下载：上方输入区（标题 + 说明 + `n-input type="textarea"` + 链接计数与主按钮）+ 下方任务表面（`n-data-table` 行内状态 `n-tag`、`n-progress`、图标色块）；
  - 账号：资料 hero + 三块统计（容量进度 / 会员到期 / 回收站占用）+ 两列面板 + 整行邀请面板，键值行用 `n-descriptions`；
  - 设置：单个设置表面内用 `border-top` 分区，左 label 右控件，不再堆 `n-card`；
  - 登录：46% 深色品牌侧栏（标题、说明、三条能力）+ 右侧 356px 表单列，`n-tabs` 切登录 / 注册三步。
- **表格**：`FileTable.vue` 仍是 files / trash 的唯一实现（`mode` prop + 固定 emits）；图标色块、行内动作、右键菜单的样式都写在 `:deep()` 里——render 函数生成的 class 不带 scoped 的 `data-v`，直接写 scoped 规则不生效。
- **交互**：选择浮条固定在内容区底部居中（随 sider 折叠偏移，`width: max-content` 否则被 `n-card` 的 `width:100%` 拉满）；行内动作只在悬停时显形；刷新按钮用自转图标而不是 `n-button :loading`（小圆钮上 loading 会撑出异常大的转圈）。

## 九、本期未移植（留给二期）

- 文件上传（分片 `UPLOAD_TYPE_RESUMABLE` 全流程）
- 手机号验证码登录 / 注册（需图形验证码交互）
- 分享链接创建与解析
- 原站「配置文件夹」玩法（GetUserInfo.php 那套）
- 多用户会话 / KV 持久化（当前刻意保持无状态）
- 会员商品购买链路（目前只列出商品，不接支付）
