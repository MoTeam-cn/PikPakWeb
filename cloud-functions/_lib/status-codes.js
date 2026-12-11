import { PikPakError } from './pikpak-client.js';

export function translateUpstream(json, httpStatus, endpoint) {
  const error = json && json.error;
  const errorCode = json && json.error_code;
  const description = (json && (json.error_description || json.error)) || 'HTTP ' + httpStatus;
  const upstream = {
    error: error || null,
    error_code: errorCode === undefined ? null : errorCode,
    error_description: json && json.error_description ? json.error_description : null,
    httpStatus,
    endpoint: endpoint || null,
  };

  const hasError = Boolean(error) || (errorCode !== undefined && errorCode !== 0 && errorCode !== null) || httpStatus >= 400;

  if (!hasError) return json;

  if (errorCode === 16 || error === 'unauthenticated' || error === 'invalid_token') {
    return { __error: new PikPakError('E_TOKEN_INVALID', { status: STATUS.TOKEN_INVALID, httpStatus: 401, upstream }) };
  }
  // 上游实际返回下划线写法 invalid_account_or_password / 4022，同时兼容带空格的历史写法
  if (error === 'invalid_account_or_password' || error === 'invalid account or password' || errorCode === 4022) {
    return { __error: new PikPakError('E_BAD_CREDENTIALS', { status: STATUS.BAD_CREDENTIALS, httpStatus: 401, upstream }) };
  }
  if (error === 'verification failed') {
    return { __error: new PikPakError('E_ACCOUNT_NOT_FOUND', { status: STATUS.ACCOUNT_NOT_FOUND, httpStatus: 404, upstream }) };
  }
  if (error === 'captcha_invalid' || errorCode === 4002) {
    return { __error: new PikPakError('E_CAPTCHA', { status: STATUS.CAPTCHA_FAILED, httpStatus: 400, upstream }) };
  }
  // 8 = 验证码频率上限；10 / aborted / 409 = 上游整体限流（探测太密时会遇到）
  if (errorCode === 8 || errorCode === 10 || error === 'aborted' || httpStatus === 409) {
    return { __error: new PikPakError('E_RATE_LIMITED', { status: STATUS.RATE_LIMITED, httpStatus: 429, upstream }) };
  }
  // 刷新令牌被拒：invalid_grant / 4126（AccessProhibited、invalidate refresh token 等）
  if (error === 'invalid_grant' || errorCode === 4126) {
    return { __error: new PikPakError('E_REFRESH_REJECTED', { status: STATUS.TOKEN_INVALID, httpStatus: 401, upstream }) };
  }
  if (errorCode === 4014) {
    return { __error: new PikPakError('E_VERIFY_CODE_WRONG', { status: STATUS.VERIFY_CODE_WRONG, httpStatus: 400, upstream }) };
  }
  if (error === 'invalid_activation_code') {
    return { __error: new PikPakError('E_ACTIVATE_CODE_INVALID', { status: STATUS.ACTIVATE_CODE_INVALID, httpStatus: 400, upstream }) };
  }
  if (error === 'activation_code_reused') {
    return { __error: new PikPakError('E_ACTIVATE_CODE_REUSED', { status: STATUS.ACTIVATE_CODE_REUSED, httpStatus: 400, upstream }) };
  }
  return {
    __error: new PikPakError('E_UPSTREAM', {
      httpStatus: httpStatus >= 400 ? httpStatus : 502,
      message: ERROR_MESSAGES.E_UPSTREAM + '：' + description,
      upstream,
    }),
  };
}


/**
 * PikPakWeb 原始 Status 码表 + 中文错误文案 + 上游错误翻译。
 *
 * 原 PikPakWeb 用 Status 数字表达一切结果（含成功 0），
 * 新实现以语义化 code 为主、status 数字为兼容字段。逐条对照见 docs/PORTING.md。
 */

export const STATUS = {
  OK: 0,
  LOGIN_FAILED: 7,
  PARAM_MISSING: 18,
  BAD_CREDENTIALS: 33,
  CAPTCHA_FAILED: 44,
  TOKEN_INVALID: 48,
  SMS_FAILED: 51,
  OFFLINE_FAILED: 58,
  DATA_ANOMALY: 72,
  RATE_LIMITED: 151,
  VERIFY_CODE_WRONG: 152,
  VERIFY_FAILED: 153,
  ACCOUNT_NOT_FOUND: 156,
  CREATE_FOLDER_FAILED: 157,
  RENAME_FAILED: 158,
  ACTIVATE_FAILED: 161,
  ACTIVATE_CODE_INVALID: 162,
  ACTIVATE_CODE_REUSED: 163,
  OFFLINE_DELETE_FAILED: 164,
  VIP_READ_FAILED: 175,
  DATA_READ_FAILED: 183,
  LIST_FAILED: 189,
  OPERATION_FAILED: 265,
};

/** 错误码 → 面向用户的中文提示（前端直接复用） */
export const ERROR_MESSAGES = {
  E_PARAM_MISSING: '缺少必要参数',
  E_TOKEN_INVALID: '登录状态已失效，请重新登录',
  E_BAD_CREDENTIALS: '账号或密码错误',
  E_ACCOUNT_NOT_FOUND: '账号不存在',
  E_CAPTCHA: '人机校验失败，请重试',
  E_RATE_LIMITED: '请求过于频繁，请稍后再试',
  E_VERIFY_CODE_WRONG: '验证码错误',
  E_VERIFY_FAILED: '验证码校验失败',
  E_LOGIN_FAILED: '登录失败',
  E_UPSTREAM: '上游接口返回错误',
  E_UPSTREAM_UNAVAILABLE: '上游接口暂时不可用',
  E_NETWORK: '网络请求失败',
  E_UNKNOWN_ACTION: '未知操作',
  E_BAD_REQUEST: '请求格式错误',
  E_NOT_ALLOWED: '目标地址不在允许范围内',
  E_FORBIDDEN: '拒绝访问',
  E_CREATE_FOLDER_FAILED: '创建文件夹失败',
  E_RENAME_FAILED: '重命名失败',
  E_OFFLINE_FAILED: '无法添加离线任务',
  E_OFFLINE_DELETE_FAILED: '删除任务失败',
  E_OPERATION_FAILED: '操作失败',
  E_ACTIVATE_FAILED: '会员兑换失败',
  E_ACTIVATE_CODE_INVALID: '会员码无效',
  E_ACTIVATE_CODE_REUSED: '该会员码已被使用',
  E_VIP_READ_FAILED: '会员信息读取失败',
  E_LIST_FAILED: '列表获取失败',
  E_DATA_READ_FAILED: '数据读取失败',
  E_FILE_NOT_FOUND: '文件不存在或无法导入',
  E_REFRESH_REJECTED: '刷新令牌已失效（可能已被轮换、或来自其它客户端/设备），请重新登录',
  E_CAPTCHA_REQUIRED: '上游要求完成人机校验，请在浏览器中通过校验后重试',
};


