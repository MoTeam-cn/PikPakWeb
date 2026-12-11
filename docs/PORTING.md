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

## 四、本期未移植（留给二期）

- 文件上传（分片 `UPLOAD_TYPE_RESUMABLE` 全流程）
- 手机号验证码登录 / 注册（需图形验证码交互）
- 分享链接创建与解析
- 原站「配置文件夹」玩法（GetUserInfo.php 那套）
- 多用户会话 / KV 持久化（当前刻意保持无状态）
- 会员商品购买链路（目前只列出商品，不接支付）
