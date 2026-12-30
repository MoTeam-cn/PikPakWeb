// 离线测试：aria2/Gopeed 状态轮询与并发槽位计算（用假 fetch，不连接真实下载器）
import {
  probeDownloader,
  pollDownloader,
  sendTaskToDownloader,
  queueConcurrencyCap,
  isSendSettledOrInFlight,
  selectSendableEntries,
  parseSendQueuePref,
  serializeSendQueuePref,
} from '../src/utils/downloaders.ts';

let pass = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass += 1; console.log('PASS ' + name); }
  else { fails.push(name + (extra ? ' -> ' + JSON.stringify(extra) : '')); console.log('FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : '')); }
}
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const originalFetch = globalThis.fetch;
let calls = [];
function installFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    const method = init.method || 'GET';
    const bodyText = init.body == null ? '' : String(init.body);
    let body = null;
    try { body = bodyText ? JSON.parse(bodyText) : null; } catch { body = null; }
    calls.push({ url: href, method, body, headers: init.headers || {} });
    const out = await handler({ url: href, method, body, headers: init.headers || {} });
    if (out instanceof Response) return out;
    return json(out);
  };
}
function rpcMethodOf(call) {
  if (call.method !== 'POST') return '';
  return call.body && typeof call.body === 'object' ? String(call.body.method ) : '';
}

try {
  /* aria2: probe 读取 max-concurrent-downloads + 默认目录 + 选项名 */
  installFetch(async ({ method, body }) => {
    if (method === 'POST' && body && body.method === 'aria2.getGlobalOption') {
      // token 在 params 第一位
      if (!Array.isArray(body.params) || body.params[0] !== 'token:s3cret') return { error: { code: 1, message: 'unauthorized' } };
      return { jsonrpc: '2.0', id: body.id, result: { dir: 'C:\\Downloads', 'max-concurrent-downloads': '3', 'split': '5', 'max-connection-per-server': '5', 'user-agent': 'old-ua' } };
    }
    return { error: { code: 1, message: 'unexpected' } };
  });
  const ariaCfg = { url: 'http://127.0.0.1:6800', token: 's3cret', dir: '', userAgent: 'UA' };
  const ariaProbe = await probeDownloader('aria2', ariaCfg);
  check('aria2 probe: 读到 max-concurrent-downloads=3', ariaProbe.maxConcurrent === 3, ariaProbe);
  check('aria2 probe: 返回选项名与默认目录', ariaProbe.optionNames.includes('split') && ariaProbe.defaultDir === 'C:\\Downloads', ariaProbe);
  check('aria2 probe: host:port 自动补 /jsonrpc 且 token 在 params 首位', calls[0].url === 'http://127.0.0.1:6800/jsonrpc' && calls[0].body.params[0] === 'token:s3cret', calls[0]);

  /* aria2: poll 并发、等待、进度、完成/失败/未知状态 */
  installFetch(async ({ method, body }) => {
    if (method !== 'POST' || !body) return { error: { code: 1, message: 'unexpected' } };
    if (body.method === 'aria2.tellActive') {
      return { jsonrpc: '2.0', id: body.id, result: [
        { gid: 'act1', status: 'active', completedLength: '50', totalLength: '100', downloadSpeed: '2048' },
        { gid: 'act-other', status: 'active', completedLength: '10', totalLength: '100', downloadSpeed: '1' },
      ] };
    }
    if (body.method === 'aria2.tellWaiting') {
      check('aria2 poll: tellWaiting 参数为 offset=0,num=1000', body.params[1] === 0 && body.params[2] === 1000, body.params);
      return { jsonrpc: '2.0', id: body.id, result: [
        { gid: 'wait1', status: 'waiting', completedLength: '0', totalLength: '100' },
        { gid: 'wait-other', status: 'waiting', completedLength: '0', totalLength: '100' },
        { gid: 'pause1', status: 'paused', completedLength: '10', totalLength: '100' },
      ] };
    }
    if (body.method === 'aria2.tellStatus') {
      const gid = body.params[1];
      if (gid === 'done1') return { jsonrpc: '2.0', id: body.id, result: { gid: 'done1', status: 'complete', completedLength: '100', totalLength: '100' } };
      if (gid === 'err1') return { jsonrpc: '2.0', id: body.id, result: { gid: 'err1', status: 'error', errorCode: '3', errorMessage: 'Resource not found', completedLength: '10', totalLength: '100' } };
      return { jsonrpc: '2.0', id: body.id, error: { code: 1, message: 'GID not found' } };
    }
    return { error: { code: 1, message: 'unexpected ' + body.method } };
  });
  const ariaPoll = await pollDownloader('aria2', ariaCfg, ['act1', 'act-other', 'wait1', 'pause1', 'done1', 'err1', 'missing1'], 4);
  check('aria2 poll: activeCount=2 waitingCount=2（paused 不占等待）', ariaPoll.activeCount === 2 && ariaPoll.waitingCount === 2, ariaPoll);
  check('aria2 poll: freeSlots = 4 - 2 - 2 = 0', ariaPoll.freeSlots === 0, ariaPoll.freeSlots);
  check('aria2 poll: 活跃进度 50% / 2048 B/s', ariaPoll.tasks.act1.phase === 'active' && ariaPoll.tasks.act1.percent === 50 && ariaPoll.tasks.act1.speed === 2048, ariaPoll.tasks.act1);
  check('aria2 poll: 已经结束的 gid 通过 tellStatus 判为 done', ariaPoll.tasks.done1.phase === 'done' && ariaPoll.tasks.done1.percent === 100, ariaPoll.tasks.done1);
  check('aria2 poll: 错误任务带 errorMessage', ariaPoll.tasks.err1.phase === 'error' && /Resource not found/.test(ariaPoll.tasks.err1.error || ''), ariaPoll.tasks.err1);
  check('aria2 poll: 等待中的 tracked 为 waiting；paused 为 paused', ariaPoll.tasks.wait1.phase === 'waiting' && ariaPoll.tasks.pause1.phase === 'paused', { wait: ariaPoll.tasks.wait1, pause: ariaPoll.tasks.pause1 });
  check('aria2 poll: 找不到的 tracked 为 unknown 且带原因', ariaPoll.tasks.missing1.phase === 'unknown' && /GID not found/.test(ariaPoll.tasks.missing1.error || ''), ariaPoll.tasks.missing1);
  check('aria2 poll: 不对 active/waiting 重复调用 tellStatus', calls.filter((c) => rpcMethodOf(c) === 'aria2.tellStatus').map((c) => c.body.params[1]).sort().join(',') === 'done1,err1,missing1', calls.map((c) => rpcMethodOf(c)));

  /* aria2: 只有 active 没有 waiting 时给出精确空闲槽位 */
  installFetch(async ({ body }) => {
    if (body.method === 'aria2.tellActive') return { jsonrpc: '2.0', id: body.id, result: [{ gid: 'a', status: 'active', completedLength: '1', totalLength: '100', downloadSpeed: '0' }] };
    if (body.method === 'aria2.tellWaiting') return { jsonrpc: '2.0', id: body.id, result: [] };
    return { error: { code: 1, message: 'unexpected' } };
  });
  const ariaFree = await pollDownloader('aria2', ariaCfg, [], 5);
  check('aria2 poll: 1 个活跃、5 个上限 → 还剩 4 个空位', ariaFree.activeCount === 1 && ariaFree.freeSlots === 4, ariaFree);

  /* Gopeed: probe 读 maxRunning + config 字段 */
  installFetch(async ({ url, method, headers }) => {
    if (url === 'http://127.0.0.1:9999/api/v1/config' && method === 'GET') {
      check('gopeed probe: 带 X-Api-Token', headers['X-Api-Token'] === 'tok', headers);
      return { code: 0, msg: '', data: { downloadDir: 'D:\\Gopeed', maxRunning: 4, protocolConfig: { http: { connections: true, userAgent: true } } } };
    }
    return { code: 1, msg: 'unexpected' };
  });
  const gopeedCfg = { url: 'http://127.0.0.1:9999', token: 'tok', dir: '' };
  const gp = await probeDownloader('gopeed', gopeedCfg);
  check('gopeed probe: maxRunning=4, 默认目录, http 选项名', gp.maxConcurrent === 4 && gp.defaultDir === 'D:\\Gopeed' && gp.optionNames.includes('connections'), gp);

  /* Gopeed: poll 从全部任务里算并发与进度，包括 done/error */
  installFetch(async ({ url }) => {
    if (url === 'http://127.0.0.1:9999/api/v1/tasks') {
      return { code: 0, msg: '', data: [
        { id: 'g-run', status: 'running', meta: { res: { size: 1000 } }, progress: { downloaded: 250, speed: 100 } },
        { id: 'g-wait', status: 'wait', size: 200, progress: { downloaded: 0, speed: 0 } },
        { id: 'g-ready', status: 'ready', size: 300, progress: { downloaded: 0, speed: 0 } },
        { id: 'g-done', status: 'done', size: 100, progress: { downloaded: 100, speed: 0 } },
        { id: 'g-err', status: 'error', size: 100, progress: { downloaded: 10, speed: 0 } },
        { id: 'g-pause', status: 'pause', size: 100, progress: { downloaded: 20, speed: 0 } },
        { id: 'g-other', status: 'running', size: 2000, progress: { downloaded: 500, speed: 50 } },
      ] };
    }
    return { code: 1, msg: 'unexpected' };
  });
  const gPoll = await pollDownloader('gopeed', gopeedCfg, ['g-run', 'g-wait', 'g-done', 'g-err', 'g-absent'], 4);
  check('gopeed poll: activeCount=2（含其他任务）, waitingCount=2, freeSlots=0', gPoll.activeCount === 2 && gPoll.waitingCount === 2 && gPoll.freeSlots === 0, gPoll);
  check('gopeed poll: meta.res.size 兜底进度 25% + speed 100', gPoll.tasks['g-run'].phase === 'active' && gPoll.tasks['g-run'].percent === 25 && gPoll.tasks['g-run'].speed === 100, gPoll.tasks['g-run']);
  check('gopeed poll: done/error/wait/absent 状态映射', gPoll.tasks['g-done'].phase === 'done' && gPoll.tasks['g-err'].phase === 'error' && gPoll.tasks['g-wait'].phase === 'waiting' && gPoll.tasks['g-absent'].phase === 'unknown', { done: gPoll.tasks['g-done'], err: gPoll.tasks['g-err'], wait: gPoll.tasks['g-wait'], absent: gPoll.tasks['g-absent'] });

  /* 提交任务返回下载器 id，供轮询绑定 */
  installFetch(async ({ body }) => {
    if (body.method === 'aria2.addUri') return { jsonrpc: '2.0', id: body.id, result: 'gid-123' };
    return { error: { code: 1, message: 'unexpected' } };
  });
  const gid = await sendTaskToDownloader('aria2', { ...ariaCfg, dir: 'C:\\Downloads', supportedOptions: ['out', 'dir', 'split', 'max-connection-per-server', 'min-split-size', 'user-agent'] }, { url: 'https://example.test/a.mp4', name: 'a.mp4', path: 'dir/a.mp4' });
  check('aria2 addUri: 返回 gid 供队列跟踪', gid === 'gid-123', gid);

  installFetch(async ({ url, method, body }) => {
    if (url === 'http://127.0.0.1:9999/api/v1/tasks' && method === 'POST') {
      const req = body;
      check('gopeed add: POST body 为 req/opts', Boolean(req.req && req.opts), req);
      return { code: 0, msg: '', data: 'task-456' };
    }
    return { code: 1, msg: 'unexpected' };
  });
  const taskId = await sendTaskToDownloader('gopeed', gopeedCfg, { url: 'https://example.test/b.mp4', name: 'b.mp4' });
  check('gopeed add: 返回任务 id 供队列跟踪', taskId === 'task-456', taskId);

  /* 队列并发上限：按下载器 maxConcurrent，但封顶 5；0 / 非法值回退 1 */
  check('queueConcurrencyCap: 64 → 5（封顶）', queueConcurrencyCap(64) === 5, queueConcurrencyCap(64));
  check('queueConcurrencyCap: 3 → 3（下载器设 3 就用 3）', queueConcurrencyCap(3) === 3, queueConcurrencyCap(3));
  check('queueConcurrencyCap: 5 → 5', queueConcurrencyCap(5) === 5, queueConcurrencyCap(5));
  check('queueConcurrencyCap: 1 → 1', queueConcurrencyCap(1) === 1, queueConcurrencyCap(1));
  check('queueConcurrencyCap: 0 → 1', queueConcurrencyCap(0) === 1, queueConcurrencyCap(0));
  check('queueConcurrencyCap: 负数 → 1', queueConcurrencyCap(-2) === 1, queueConcurrencyCap(-2));
  check('queueConcurrencyCap: NaN → 1', queueConcurrencyCap(NaN) === 1, queueConcurrencyCap(NaN));
  check('queueConcurrencyCap: undefined / null / 字符串 → 1', queueConcurrencyCap(undefined) === 1 && queueConcurrencyCap(null) === 1 && queueConcurrencyCap('abc') === 1 && queueConcurrencyCap('') === 1, [queueConcurrencyCap(undefined), queueConcurrencyCap(null), queueConcurrencyCap('abc'), queueConcurrencyCap('')]);
  check('queueConcurrencyCap: Infinity → 1', queueConcurrencyCap(Infinity) === 1, queueConcurrencyCap(Infinity));
  check('queueConcurrencyCap: 2.9 → 2；\'4\' → 4', queueConcurrencyCap(2.9) === 2 && queueConcurrencyCap('4') === 4, [queueConcurrencyCap(2.9), queueConcurrencyCap('4')]);

  /* 「发送队列」开关持久化：默认开，只有明确的关闭值才关 */
  check('parseSendQueuePref: 无存储默认开', parseSendQueuePref(null) === true && parseSendQueuePref(undefined) === true && parseSendQueuePref('') === true);
  check('parseSendQueuePref: 1 / true 开', parseSendQueuePref('1') === true && parseSendQueuePref('true') === true);
  check('parseSendQueuePref: 0 / false / off 关（忽略大小写空格）', parseSendQueuePref('0') === false && parseSendQueuePref('false') === false && parseSendQueuePref(' OFF ') === false);
  check('parseSendQueuePref: 非法值回退开', parseSendQueuePref('garbage') === true, parseSendQueuePref('garbage'));
  check('serializeSendQueuePref: 开=1 / 关=0，可往返解析', serializeSendQueuePref(true) === '1' && serializeSendQueuePref(false) === '0' && parseSendQueuePref(serializeSendQueuePref(false)) === false && parseSendQueuePref(serializeSendQueuePref(true)) === true);

  /* 同目标继续 / 直接发送：已完成或仍在下载器里的 gid 不重复发送 */
  const entries = [
    { name: 'queued-new', sendState: 'queued' },
    { name: 'queued-with-gid', sendState: 'queued', gid: 'g-x' },
    { name: 'downloading', sendState: 'downloading', gid: 'g1' },
    { name: 'waiting', sendState: 'waiting', gid: 'g2' },
    { name: 'done', sendState: 'done', gid: 'g3' },
    { name: 'error', sendState: 'error', gid: 'g4' },
    { name: 'resolving', sendState: 'resolving' },
    { name: 'idle' },
  ];
  check('isSendSettledOrInFlight: done / downloading+gid / waiting+gid 跳过', isSendSettledOrInFlight(entries[4]) && isSendSettledOrInFlight(entries[2]) && isSendSettledOrInFlight(entries[3]));
  check('isSendSettledOrInFlight: queued / error / 无 gid 的 downloading 不跳过', !isSendSettledOrInFlight(entries[0]) && !isSendSettledOrInFlight(entries[5]) && !isSendSettledOrInFlight({ sendState: 'downloading' }) && !isSendSettledOrInFlight(entries[7]));
  const directBatch = selectSendableEntries(entries).map((entry) => entry.name);
  check('selectSendableEntries: 直接发送只选 queued 且无 gid 的条目，不含已完成 / 在下载 gid', directBatch.join(',') === 'queued-new', directBatch);
} finally {
  globalThis.fetch = originalFetch;
}

console.log(pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
