/**
 * 本地 UI 调试用的假上游（PIKPAK_MOCK=1 时启用）。
 *
 * 目的：没有 PikPak 账号、或上游限流/风控时，也能完整预览和调试前端交互。
 * 只替换「上游 fetch」，业务代码、路由、错误处理全部走真实链路 —— 因此它验证的是真前端。
 */
const now = Date.now();
const iso = (offsetMs) => new Date(now - offsetMs).toISOString();

let folderSeq = 0;

function files(parentId) {
  const base = [
    { id: 'f-movies', kind: 'drive#folder', name: '电影', parent_id: '', size: '0', modified_time: iso(86400000 * 3) },
    { id: 'f-docs', kind: 'drive#folder', name: '文档', parent_id: '', size: '0', modified_time: iso(86400000 * 9) },
    { id: 'f-dl', kind: 'drive#folder', name: '离线下载', parent_id: '', size: '0', modified_time: iso(3600000) },
  ];
  const media = [
    { id: 'm1', kind: 'drive#file', name: '示例影片.2024.1080p.mkv', parent_id: 'f-movies', size: String(4.2 * 1024 ** 3), modified_time: iso(7200000), file_extension: 'mkv', phase: 'PHASE_TYPE_COMPLETE', web_content_link: 'https://example.com/demo.mkv' },
    { id: 'm2', kind: 'drive#file', name: '会议记录.mp3', parent_id: 'f-movies', size: String(12 * 1024 ** 2), modified_time: iso(1800000), file_extension: 'mp3', phase: 'PHASE_TYPE_COMPLETE' },
    { id: 'm3', kind: 'drive#file', name: '设计稿.png', parent_id: 'f-docs', size: String(860 * 1024), modified_time: iso(600000), file_extension: 'png', phase: 'PHASE_TYPE_COMPLETE', thumbnail: { url: 'https://backstage-img-ssl.a.88cdn.com/demo.png' } },
    { id: 'm4', kind: 'drive#file', name: '项目资料.zip', parent_id: 'f-docs', size: String(58 * 1024 ** 2), modified_time: iso(86400000), file_extension: 'zip', phase: 'PHASE_TYPE_COMPLETE' },
    { id: 'm5', kind: 'drive#file', name: '未完成任务.mp4', parent_id: 'f-dl', size: String(1.1 * 1024 ** 3), modified_time: iso(120000), file_extension: 'mp4', phase: 'PHASE_TYPE_RUNNING', progress: 0.42 },
  ];
  const standalone = { id: 'root1', kind: 'drive#file', name: '根目录说明.pdf', parent_id: '', size: String(2.4 * 1024 ** 2), modified_time: iso(300000), file_extension: 'pdf', phase: 'PHASE_TYPE_COMPLETE' };
  const all = base.concat(media).concat([standalone]);
  return all.filter((f) => (f.parent_id || '') === (parentId || ''));
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createMockFetch() {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = (init.method || 'GET').toUpperCase();
    let body = {};
    try {
      body = init.body ? JSON.parse(String(init.body)) : {};
    } catch {
      body = {};
    }

    /* 账号 */
    if (path.endsWith('/v1/shield/captcha/init')) return json({ captcha_token: 'ck0.mock', expires_in: 600 });
    if (path.endsWith('/v1/auth/signin')) {
      return json({
        access_token: 'mock-access',
        refresh_token: 'mock-refresh',
        expires_in: 7200,
        sub: 'mock-user',
        device_id: body.device_id || 'mock-device',
      });
    }
    if (path.endsWith('/v1/auth/token')) {
      return json({ access_token: 'mock-access-2', refresh_token: 'mock-refresh', expires_in: 7200 });
    }
    if (path.endsWith('/v1/user/me')) return json({ sub: 'mock-user', name: '演示账号', email: 'demo@example.com', picture: '' });

    /* 文件 */
    if (path.endsWith('/drive/v1/files') && method === 'GET') {
      const parent = url.searchParams.get('parent_id') || '';
      return json({ kind: 'drive#fileList', files: files(parent), next_page_token: '' });
    }
    if (path.endsWith('/drive/v1/files') && method === 'POST') {
      const isFolder = body.kind === 'drive#folder';
      if (isFolder) folderSeq += 1;
      return json({
        file: { id: isFolder ? 'new-folder-' + folderSeq : 'new-file', name: body.name || '新项目', kind: body.kind },
        task: body.upload_type === 'UPLOAD_TYPE_URL' ? { id: 'task-' + (folderSeq += 1), name: '离线任务', phase: 'PHASE_TYPE_RUNNING', progress: 0 } : undefined,
      });
    }
    if (path.includes('/drive/v1/files/') && method === 'PATCH') return json({ id: 'x', name: body.name });
    if (path.includes('/drive/v1/files/') && method === 'GET') {
      return json({ id: 'x', name: '示例影片.2024.1080p.mkv', size: String(4.2 * 1024 ** 3), web_content_link: 'https://example.com/demo.mkv', phase: 'PHASE_TYPE_COMPLETE' });
    }
    if (path.includes('trash:empty')) return json({});
    if (path.includes('/drive/v1/files:batch')) return json({ task_id: 'batch-' + Date.now() });

    /* 任务 / 账号数据 */
    if (path.endsWith('/drive/v1/tasks') && method === 'GET') {
      return json({
        tasks: [
          { id: 't1', name: 'magnet 示例任务', phase: 'PHASE_TYPE_RUNNING', progress: 0.63, file_size: String(2.4 * 1024 ** 3), created_time: iso(600000) },
          { id: 't2', name: '已完成任务', phase: 'PHASE_TYPE_COMPLETE', progress: 1, file_size: String(780 * 1024 ** 2), created_time: iso(86400000) },
        ],
        next_page_token: '',
      });
    }
    if (path.endsWith('/drive/v1/tasks') && method === 'DELETE') return json({});
    if (path.endsWith('/drive/v1/about')) return json({ quota: { limit: String(10 * 1024 ** 4), usage: String(3.2 * 1024 ** 4), usage_in_trash: String(120 * 1024 ** 2) } });
    if (path.endsWith('/privilege/vip')) return json({ result: 'ACCEPTED', data: { status: 'VIP', expire: iso(-86400000 * 120) } });
    if (path.includes('activation-code')) return json({ result: 'ACCEPTED' });
    if (path.includes('inviteInfo')) return json({ add_days: '30', invite_code: 'MOCK123', invited_count: '3' });

    return json({}, 404);
  };
}
