/**
 * 离线下载（AddOffline.php / Lisst_Task.php / DeleteOffline.php）
 * 与账号数据（GetUserQuota.php / VIPExpiredTime.php / MemberCode.php / InviteInfo.php）
 * 以及环境诊断动作。
 */
import { PikPakError, STATUS } from './pikpak-client.js';
import { buildCaptchaMeta, captchaCacheState, newDeviceId, obtainCaptchaToken } from './captcha.js';
import { drive, user } from './channels.js';
import { requireParam, requireToken } from './actions-auth.js';

export const EXTRA_ACTIONS = {  /* ---------- 离线下载 ---------- */

  /** 添加离线任务（对应 AddOffline.php） */
  'offline.add': async (cfg, params, ctx) => {
    const url = requireParam(params, 'url');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: {
        kind: 'drive#file',
        parent_id: params.parent_id || '',
        upload_type: 'UPLOAD_TYPE_URL',
        url: { url },
        folder_type: params.folder_type || '',
      },
    });
    const task = data.task || {};
    if (!task.id) {
      throw new PikPakError('E_OFFLINE_FAILED', { status: STATUS.OFFLINE_FAILED, httpStatus: 502 });
    }
    return {
      task_id: task.id,
      name: task.name || data.file && data.file.name,
      file_id: data.file && data.file.id,
      phase: task.phase,
      progress: task.progress,
    };
  },

  /** 离线任务列表 */
  'offline.list': async (cfg, params, ctx) => {
    const filters = params.filters || {
      phase: { in: 'PHASE_TYPE_PENDING,PHASE_TYPE_RUNNING,PHASE_TYPE_ERROR,PHASE_TYPE_COMPLETE' },
    };
    const data = await drive(cfg, {
      path: '/drive/v1/tasks',
      token: requireToken(ctx),
      query: {
        type: params.type || 'offline',
        page_size: params.page_size || 100,
        page_token: params.page_token || '',
        filters: typeof filters === 'string' ? filters : JSON.stringify(filters),
        with: params.with,
      },
    });
    return { tasks: data.tasks || [], next_page_token: data.next_page_token || '' };
  },

  /** 删除离线任务（对应 DeleteOffline.php） */
  'offline.delete': async (cfg, params, ctx) => {
    const taskIds = requireParam(params, 'task_ids');
    const joined = Array.isArray(taskIds) ? taskIds.join(',') : String(taskIds);
    try {
      await drive(cfg, {
        path: '/drive/v1/tasks',
        method: 'DELETE',
        token: requireToken(ctx),
        query: { task_ids: joined },
      });
    } catch (err) {
      if (err instanceof PikPakError && err.code === 'E_TOKEN_INVALID') throw err;
      throw new PikPakError('E_OFFLINE_DELETE_FAILED', { status: STATUS.OFFLINE_DELETE_FAILED, httpStatus: 502 });
    }
    return { deleted: joined.split(',').filter(Boolean) };
  },

  /* ---------- 账号数据 ---------- */

  /** 容量（对应 GetUserQuota.php） */
  'about.quota': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/drive/v1/about', token: requireToken(ctx) });
    const quota = data.quota || {};
    if (quota.limit === undefined) {
      throw new PikPakError('E_DATA_READ_FAILED', { status: STATUS.DATA_READ_FAILED, httpStatus: 502 });
    }
    return { limit: quota.limit, usage: quota.usage, usage_in_trash: quota.usage_in_trash, free: Math.max(0, Number(quota.limit) - Number(quota.usage)) };
  },

  /** 会员信息（对应 VIPExpiredTime.php） */
  'vip.info': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/drive/v1/privilege/vip', token: requireToken(ctx) });
    const payload = data.data || {};
    return { status: payload.status || 'NON_VIP', expire: payload.expire || '', result: data.result || null };
  },

  /** 兑换会员码（对应 MemberCode.php） */
  'vip.activate': async (cfg, params, ctx) => {
    const code = requireParam(params, 'activation_code');
    const data = await drive(cfg, {
      path: '/vip/v1/order/activation-code',
      method: 'POST',
      token: requireToken(ctx),
      body: { activation_code: code },
    });
    if (data.result !== 'ACCEPTED') {
      throw new PikPakError('E_ACTIVATE_FAILED', { status: STATUS.ACTIVATE_FAILED, httpStatus: 502, upstream: data });
    }
    return { activated: true };
  },

  /** 邀请信息（对应 InviteInfo.php） */
  'invite.info': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/vip/v1/activity/inviteInfo', token: requireToken(ctx) });
    if (data.add_days === undefined) {
      throw new PikPakError('E_DATA_READ_FAILED', { status: STATUS.DATA_READ_FAILED, httpStatus: 502 });
    }
    return data;
  },
};

