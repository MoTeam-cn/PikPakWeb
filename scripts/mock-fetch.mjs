/**
 * 本地 UI 调试用的假上游（PIKPAK_MOCK=1 时启用）。
 *
 * 目的：没有 PikPak 账号、或上游限流/风控时，也能完整预览和调试前端交互。
 * 只替换「上游 fetch」，业务代码、路由、错误处理全部走真实链路 —— 因此它验证的是真前端。
 */
const now = Date.now();
const iso = (offsetMs) => new Date(now - offsetMs).toISOString();

let folderSeq = 0;
/** 秒传导入新建的假文件：让 mock 里导入后刷新列表能真的看到它落在当前目录 */
const importedFiles = [];

/** 演示用 gcid：真实 SHA1 需要上游数据，这里只保证 40 位十六进制且每个文件稳定不同 */
function demoHash(seed) {
  let out = '';
  for (let i = 0; i < 40; i += 1) {
    out += ((seed.charCodeAt(i % seed.length) * 7 + i * 11) % 16).toString(16);
  }
  return out.toUpperCase();
}

function files(parentId) {
  const base = [
    { id: 'f-movies', kind: 'drive#folder', name: '电影', parent_id: '', size: '0', modified_time: iso(86400000 * 3) },
    { id: 'f-docs', kind: 'drive#folder', name: '文档', parent_id: '', size: '0', modified_time: iso(86400000 * 9) },
    { id: 'f-dl', kind: 'drive#folder', name: '离线下载', parent_id: '', size: '0', modified_time: iso(3600000) },
  ];
  const media = [
    // 预览测试素材走本地 scripts/demo（devServer 静态映射到 /demo），不依赖真实账号
    { id: 'm1', kind: 'drive#file', name: '示例影片.2024.1080p.mkv', parent_id: 'f-movies', size: String(4.2 * 1024 ** 3), modified_time: iso(7200000), file_extension: 'mkv', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/sample.mp4' },
    { id: 'm2', kind: 'drive#file', name: '会议记录.mp3', parent_id: 'f-movies', size: String(12 * 1024 ** 2), modified_time: iso(1800000), file_extension: 'mp3', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/meeting.mp3' },
    { id: 'm3', kind: 'drive#file', name: '设计稿.png', parent_id: 'f-docs', size: String(860 * 1024), modified_time: iso(600000), file_extension: 'png', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/design.png', thumbnail: { url: '/demo/design.png' } },
    { id: 'm4', kind: 'drive#file', name: '项目资料.zip', parent_id: 'f-docs', size: String(60297), modified_time: iso(86400000), file_extension: 'zip', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/archive.zip' },
    { id: 'm5', kind: 'drive#file', name: '未完成任务.mp4', parent_id: 'f-dl', size: String(1.1 * 1024 ** 3), modified_time: iso(120000), file_extension: 'mp4', phase: 'PHASE_TYPE_RUNNING', progress: 0.42 },
    { id: 'm6', kind: 'drive#file', name: '旅行日志.mp4', parent_id: 'f-movies', size: String(1128375), modified_time: iso(5400000), file_extension: 'mp4', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/sample.mp4' },
    { id: 'm7', kind: 'drive#file', name: '产品说明.pdf', parent_id: 'f-docs', size: String(6685), modified_time: iso(3600000), file_extension: 'pdf', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/spec.pdf' },
    { id: 'm8', kind: 'drive#file', name: '项目计划.docx', parent_id: 'f-docs', size: String(2304), modified_time: iso(3000000), file_extension: 'docx', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/plan.docx' },
    { id: 'm9', kind: 'drive#file', name: '预算表.xlsx', parent_id: 'f-docs', size: String(3150), modified_time: iso(2400000), file_extension: 'xlsx', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/budget.xlsx' },
  ];
  const standalone = [
    { id: 'root1', kind: 'drive#file', name: '根目录说明.pdf', parent_id: '', size: String(6685), modified_time: iso(300000), file_extension: 'pdf', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/spec.pdf' },
    { id: 'root2', kind: 'drive#file', name: '更新日志.md', parent_id: '', size: String(1024), modified_time: iso(240000), file_extension: 'md', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/note.md' },
    { id: 'root3', kind: 'drive#file', name: '素材包.zip', parent_id: '', size: String(60297), modified_time: iso(420000), file_extension: 'zip', phase: 'PHASE_TYPE_COMPLETE', web_content_link: '/demo/archive.zip' },
  ];
  const all = base.concat(media).concat(standalone).concat(importedFiles);
  for (const file of all) {
    if (file.kind === 'drive#file' && !file.hash) file.hash = demoHash(file.id);
  }
  return all.filter((f) => (f.parent_id || '') === (parentId || ''));
}

/** 详情接口按 id 回查，预览拿不到 web_content_link 时走这里 */
function findFile(id) {
  const all = [];
  for (const folder of ['', 'f-movies', 'f-docs', 'f-dl']) all.push(...files(folder));
  return all.find((f) => f.id === id) || null;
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
      // 秒传：上游命中 hash 时直接回 UPLOAD_TYPE_UNKNOWN + file，不会给上传地址
      if (body.upload_type === 'UPLOAD_TYPE_RESUMABLE') {
        const imported = {
          id: 'hash-' + Date.now(),
          kind: 'drive#file',
          name: body.name,
          size: String(body.size),
          hash: body.hash,
          parent_id: body.parent_id || '',
          modified_time: iso(0),
          file_extension: String(body.name || '').split('.').pop() || '',
          phase: 'PHASE_TYPE_COMPLETE',
        };
        importedFiles.push(imported);
        return json({ upload_type: 'UPLOAD_TYPE_UNKNOWN', file: imported });
      }
      const isFolder = body.kind === 'drive#folder';
      if (isFolder) folderSeq += 1;
      return json({
        file: { id: isFolder ? 'new-folder-' + folderSeq : 'new-file', name: body.name || '新项目', kind: body.kind },
        task: body.upload_type === 'UPLOAD_TYPE_URL' ? { id: 'task-' + (folderSeq += 1), name: '离线任务', phase: 'PHASE_TYPE_RUNNING', progress: 0 } : undefined,
      });
    }
    if (path.includes('/drive/v1/files/') && method === 'PATCH') return json({ id: 'x', name: body.name });
    if (path.includes('/drive/v1/files/') && method === 'GET') {
      const id = decodeURIComponent(path.split('/drive/v1/files/')[1] || '').replace(/\/.*$/, '');
      const found = findFile(id);
      if (found) return json(found);
      return json({ id, name: '示例影片.2024.1080p.mkv', size: String(4.2 * 1024 ** 3), web_content_link: '/demo/sample.mp4', phase: 'PHASE_TYPE_COMPLETE' });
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
