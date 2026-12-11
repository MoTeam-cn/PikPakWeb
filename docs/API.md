# 边缘接口契约

所有业务请求走同一个入口，令牌通过请求头传递，边缘侧无状态。

```
POST /api/rpc
content-type: application/json
x-pikpak-token: <access_token>        // 登录后才需要
x-device-id: <device_id>              // 登录返回后必须一直带，PikPak 会把令牌绑定到设备
```

```json
{ "action": "file.list", "params": { "parent_id": "", "page_size": 200 } }
```

## 响应信封

成功：

```json
{ "ok": true, "data": { "action": "file.list", "files": [], "next_page_token": "" } }
```

失败（HTTP 状态码同时反映错误类别）：

```json
{
  "ok": false,
  "error": {
    "code": "E_TOKEN_INVALID",
    "message": "登录状态已失效，请重新登录",
    "status": 48,
    "upstream": {
      "error": "unauthenticated",
      "error_code": 16,
      "error_description": "Unauthenticated, please re-login",
      "httpStatus": 401,
      "endpoint": "GET https://api-drive.mypikpak.com/drive/v1/files"
    }
  }
}
```

`error.upstream.endpoint` 是**具体哪条上游接口**出的错。排障时先看它：
`/v1/auth/signin` 是登录本身，`/v1/auth/token` 是刷新令牌，两者报错含义完全不同。

`status` 是 PikPakWeb 原始 Status 数字（见 [PORTING.md](PORTING.md)），`code` 是语义化错误码，前端以 `code` 为准。

## 其他端点

| 端点 | 说明 |
|---|---|
| `GET /api/health` | 返回 `{ service, version, runtime, proxy_download, time }` |
| `GET /api/stream?url=&name=` | 直链代理，支持 `Range`（视频拖动进度条），只放行 PikPak 域名。带 `name` 时响应 `content-disposition: attachment`（下载）；不带 `name` 时按 `inline` 返回，供视频 / 图片 / PDF 预览 |
| `OPTIONS /api/*` | CORS 预检，返回 204 |

## 动作清单

### 账号

| action | params | data |
|---|---|---|
| `auth.login` | `username`, `password`, 可选 `device_id` / `captcha_token` | `access_token`, `refresh_token`, `expires_in`, `sub`, `device_id`, `captcha_url`, `user` |
| `auth.refresh` | `refresh_token`, `device_id` | `access_token`, `refresh_token`, `expires_in`, `device_id` |
| `auth.verification.send` | `email` | `verification_id`, `expires_in` |
| `auth.verification.verify` | `verification_id`, `verification_code` | `verification_token` |
| `auth.signup` | `email`, `password`, `verification_token` | `access_token`, `refresh_token`, `expires_in`, `sub` |
| `auth.me` | — | `sub`, `name`, `email`, `picture`, `level` |
| `auth.captcha.submit` | `captcha_token` | `stored`, `expires_in`（人工过验后回传 token 进缓存，全站复用；不需要登录态） |

### 文件

| action | params | data |
|---|---|---|
| `file.list` | `parent_id`, `page_token`, `page_size`, `order`, `trashed`, `filters` | `files[]`, `next_page_token` |
| `file.detail` | `id` | `name`, `size`, `hash`, `web_content_link`, `medias[]`, `thumbnail` |
| `file.folder.create` | `name`, `parent_id` | `id`, `name` |
| `file.rename` | `id`, `name` | `id`, `name` |
| `file.batch` | `operation`(`trash`\|`untrash`\|`copy`\|`move`\|`delete`), `ids[]`, `to_parent_id`（复制/移动必填） | `task_id`；上游字段是 `to: { parent_id }`，这里做了映射 |
| `file.emptyTrash` | — | `emptied`（上游是 `DELETE /drive/v1/files/trash:empty`，POST 会 501） |
| `file.importByHash` | `name`, `size`, `hash`, `parent_id` | `imported`, `file` |

`file.list` 的默认过滤条件与 PikPakWeb 一致：`{"phase":{"eq":"PHASE_TYPE_COMPLETE"},"trashed":{"eq":false}}`；
`trashed: true` 时改为 `{"phase":{"eq":"PHASE_TYPE_COMPLETE"},"trashed":{"eq":true}}` 且默认 `parent_id: "*"`。
`order` 上游只接受整型枚举（传字符串会 400，已实测），核心仅在这个参数是纯数字时才透传；
默认不传，排序由前端在当前页内完成。

#### 秒传链接

`file.importByHash` 只接收拆开的三个字段，站内把它封装成一条可转发的文本，格式固定为：

```
pikpak-edge://import?hash=<40位Gcid>&size=<字节数>&name=<URL 编码的文件名>
```

- 导出：`file.list` 的行通常不带 `hash`，需要时逐条 `file.detail` 取；目录不导出。多选只导出文件，链接列表一起复制。
- 导入：`src/utils/hashLink.ts` 的 `parseHashLink()` 校验 40 位十六进制、正整数大小和非空文件名，再把 `{ name, size, hash }`
  交给 `file.importByHash`（`parent_id` 用当前目录）。`size` 始终换算成十进制字节数，上游不接受 `1.5GB` 这种写法。
- 兼容输入：任意带 `hash/gcid/sha1`、`size/file_size/length/bytes`、`name/file_name/filename` 查询参数的 http(s) 链接、
  JSON 对象、`hash|size|name` 竖线格式和 `hash size name` 空格格式；文件名里的中文和空格会原样还原。
- mock：`scripts/mock-fetch.mjs` 给每个 `drive#file` 填 40 位 `hash`，并按 `upload_type === 'UPLOAD_TYPE_RESUMABLE'` 返回
  `UPLOAD_TYPE_UNKNOWN` 的导入结果，方便离线验收导出/导入闭环。

### 离线下载

| action | params | data |
|---|---|---|
| `offline.add` | `url`, `parent_id` | `task_id`, `name`, `file_id` |
| `offline.list` | `page_token`, `page_size`, `type`, `filters` | `tasks[]`, `next_page_token` |
| `offline.delete` | `task_ids`(string \| string[]) | `deleted[]` |

### 账号数据

| action | params | data |
|---|---|---|
| `about.quota` | — | `limit`, `usage`, `usage_in_trash`, `free` |
| `vip.info` | — | `status`, `expire`, `result` |
| `vip.activate` | `activation_code` | `activated` |
| `invite.info` | — | 上游原始邀请结构（`add_days` 等） |
| `system.diagnose` | 可选 `email` | `auth_mode`, `captcha_meta`, `captcha_redirect_uri`, `country_code`, `human_captcha_required`, `captcha_event`, `note`（不需要令牌，不碰账号数据） |

## 错误码

| code | HTTP | 说明 |
|---|---|---|
| `E_PARAM_MISSING` | 400 | 缺参数（`error.detail` 指出字段） |
| `E_BAD_REQUEST` | 400/404/405 | 报文或路径不合法 |
| `E_UNKNOWN_ACTION` | 404 | action 不存在 |
| `E_TOKEN_INVALID` | 401 | 令牌失效，需重新登录或刷新 |
| `E_BAD_CREDENTIALS` | 401 | 账号或密码错误 |
| `E_ACCOUNT_NOT_FOUND` | 404 | 账号不存在 |
| `E_CAPTCHA` | 400 | 人机校验失败 |
| `E_RATE_LIMITED` | 429 | 触发上游频率限制 |
| `E_VERIFY_CODE_WRONG` | 400 | 验证码错误 |
| `E_VERIFY_FAILED` | 400 | 验证码校验失败 |
| `E_REFRESH_REJECTED` | 401 | 刷新令牌被拒（`invalid_grant` / `AccessProhibited`），需重新登录 |
| `E_CAPTCHA_REQUIRED` | 400 | 上游要求人工过人机校验，`error.detail` 是校验页地址；过完后回跳 `/captcha-callback` 自动回填 token |
| `E_NOT_ALLOWED` / `E_FORBIDDEN` | 403 | 代理目标不在白名单 / 代理被关闭 |
| `E_FILE_NOT_FOUND` | 404 | 秒传时上游找不到同 hash 文件 |
| `E_OFFLINE_FAILED` / `E_OFFLINE_DELETE_FAILED` | 502 | 离线任务失败 |
| `E_CREATE_FOLDER_FAILED` / `E_RENAME_FAILED` / `E_OPERATION_FAILED` | 502 | 文件操作失败 |
| `E_ACTIVATE_FAILED` / `E_ACTIVATE_CODE_INVALID` / `E_ACTIVATE_CODE_REUSED` | 502/400 | 会员码相关 |
| `E_LIST_FAILED` / `E_DATA_READ_FAILED` / `E_VIP_READ_FAILED` | 502 | 上游数据结构不符预期 |
| `E_UPSTREAM` | 上游码 | 未分类的上游错误 |
| `E_UPSTREAM_UNAVAILABLE` | 502 | 上游返回非 JSON（网关错误页等） |
| `E_NETWORK` | 502 | 上游不可达或超时 |
