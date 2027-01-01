// 离线测试：「按清单找回」的清单解析、候选匹配/排序与文件夹扫描（内存假文件树，不访问网络）
import { parseRecoverList, recoverScanRoots, scanRecoverMatches } from '../src/utils/recover.ts';
import { stripLtxSuffix } from '../src/utils/filename-clean.ts';

let pass = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass += 1; console.log('PASS ' + name); }
  else {
    const suffix = extra === undefined ? '' : ' -> ' + JSON.stringify(extra);
    fails.push(name + suffix);
    console.log('FAIL ' + name + suffix);
  }
}
function eq(name, actual, expected) {
  const actualText = JSON.stringify(actual);
  const expectedText = JSON.stringify(expected);
  const ok = actualText === expectedText;
  check(name, ok, ok ? undefined : { actual, expected });
}

const folder = (id, name) => ({ id, name, kind: 'drive#folder' });
const file = (id, name, size) => ({ id, name, kind: 'drive#file', size: String(size === undefined ? 0 : size) });

/** 用内存树 + 页大小模拟 PikPak listFiles（pageToken 形如 tok-偏移） */
function createPagedList(tree, pageSize) {
  const calls = [];
  const listFiles = async (parentId, pageToken) => {
    calls.push({ parentId, pageToken });
    const all = tree[parentId] || [];
    const offset = pageToken ? Number(String(pageToken).replace(/^tok-/, '')) : 0;
    const files = all.slice(offset, offset + pageSize);
    const nextOffset = offset + pageSize;
    return { files, next_page_token: nextOffset < all.length ? 'tok-' + nextOffset : '' };
  };
  return { listFiles, calls };
}

/** 测试侧独立计算尾段匹配数（用于断言候选排序） */
function trailingCount(hint, path) {
  const left = String(hint || '').replace(/\\/g, '/').split('/').filter((segment) => segment.trim() !== '');
  const right = String(path || '').replace(/\\/g, '/').split('/').filter((segment) => segment.trim() !== '');
  let matched = 0;
  let li = left.length - 1;
  let ri = right.length - 1;
  while (li >= 0 && ri >= 0) {
    const l = li === left.length - 1 ? stripLtxSuffix(left[li].trim()).toLowerCase() : left[li].trim().toLowerCase();
    const r = ri === right.length - 1 ? stripLtxSuffix(right[ri].trim()).toLowerCase() : right[ri].trim().toLowerCase();
    if (l !== r) break;
    matched += 1;
    li -= 1;
    ri -= 1;
  }
  return matched;
}
function assertSorted(label, groups) {
  let ok = true;
  const details = [];
  for (const group of groups) {
    const scored = group.candidates.map((candidate) => ({
      trailing: trailingCount(group.entry.pathHint, candidate.path),
      sizeMatch: group.entry.size > 0 && Number(candidate.file.size) === group.entry.size,
      path: candidate.path,
    }));
    for (let i = 1; i < scored.length; i += 1) {
      const prev = scored[i - 1];
      const cur = scored[i];
      const ordered = prev.trailing > cur.trailing
        || (prev.trailing === cur.trailing && (prev.sizeMatch ? 1 : 0) > (cur.sizeMatch ? 1 : 0))
        || (prev.trailing === cur.trailing && prev.sizeMatch === cur.sizeMatch && prev.path.localeCompare(cur.path) <= 0);
      if (!ordered) { ok = false; details.push({ entry: group.entry.name, prev, cur }); }
    }
    const expectedAmbiguous = scored.length > 1 && scored[0].trailing === scored[1].trailing && scored[0].sizeMatch === scored[1].sizeMatch;
    if (group.ambiguous !== expectedAmbiguous) { ok = false; details.push({ entry: group.entry.name, ambiguous: group.ambiguous, expectedAmbiguous }); }
  }
  check(label, ok, details);
}

/* ============================ 1. parseRecoverList ============================ */

{
  const modlText = [
    '# MODL-UNFINISHED-V1',
    '# exported-at: 2027-01-01T10:00:00+08:00',
    '# 未完成文件清单',
    '{"name":"01.mp4","path":"/vol1/1000/Downloads/我的资源/电影/合集/01.mp4","size":1000}',
    '{"name":"02.mp4","path":"/vol1/1000/Downloads/我的资源/电影/合集/02.mp4","size":"2000"}',
    '{"name":"影片.mp4 ltx","path":"/vol1/1000/Downloads/影片.mp4 ltx","size":0}',
    '',
    '# end',
  ].join('\r\n');
  const parsed = parseRecoverList(modlText);
  eq('parse MoDL: 条目数', parsed.entries.length, 3);
  eq('parse MoDL: 第 1 条 (size 数字)', parsed.entries[0], { name: '01.mp4', pathHint: '/vol1/1000/Downloads/我的资源/电影/合集/01.mp4', size: 1000 });
  eq('parse MoDL: 第 2 条 (size 字符串转数字)', parsed.entries[1], { name: '02.mp4', pathHint: '/vol1/1000/Downloads/我的资源/电影/合集/02.mp4', size: 2000 });
  eq('parse MoDL: 第 3 条 (name 去 ltx，pathHint 原样保留)', parsed.entries[2], { name: '影片.mp4', pathHint: '/vol1/1000/Downloads/影片.mp4 ltx', size: 0 });
  eq('parse MoDL: 无警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList([
    '我的资源/电影/合集/01.mp4',
    'D:\\Downloads\\我的资源\\电影\\02.mp4',
    './相对/目录/./03.mp4',
    '电影/影片.mp4 ltx',
    '裸文件名.mp4',
    '裸文件名2.MP4 ltx',
    '目录/带%20编码.mp4',
    '  前后空白/04.mp4  ',
  ].join('\n'));
  eq('parse 普通路径/裸文件名: 条目', parsed.entries, [
    { name: '01.mp4', pathHint: '我的资源/电影/合集/01.mp4', size: 0 },
    { name: '02.mp4', pathHint: 'D:/Downloads/我的资源/电影/02.mp4', size: 0 },
    { name: '03.mp4', pathHint: '相对/目录/./03.mp4', size: 0 },
    { name: '影片.mp4', pathHint: '电影/影片.mp4 ltx', size: 0 },
    { name: '裸文件名.mp4', pathHint: '裸文件名.mp4', size: 0 },
    { name: '裸文件名2.MP4', pathHint: '裸文件名2.MP4', size: 0 },
    { name: '带%20编码.mp4', pathHint: '目录/带%20编码.mp4', size: 0 },
    { name: '04.mp4', pathHint: '前后空白/04.mp4', size: 0 },
  ]);
  eq('parse 普通路径: 无警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList(JSON.stringify({
    version: 1,
    files: [
      '目录/甲.mp4',
      { name: '乙.mp4 ltx', path: '/data/乙.mp4 ltx', size: '321' },
      { name: '丙.mp4', size: 10 },
      '目录/甲.mp4',
    ],
  }));
  eq('parse 整段 {files:[...]}: 条目', parsed.entries, [
    { name: '甲.mp4', pathHint: '目录/甲.mp4', size: 0 },
    { name: '乙.mp4', pathHint: '/data/乙.mp4 ltx', size: 321 },
    { name: '丙.mp4', pathHint: '丙.mp4', size: 10 },
  ]);
  eq('parse 整段 {files:[...]}: 无警告', parsed.warnings, []);
}

{
  const pretty = [
    '{',
    '  "files": [',
    '    {"name": "a.mp4", "path": "dir/a.mp4", "size": 5},',
    '    "dir/b.mp4"',
    '  ]',
    '}',
  ].join('\n');
  const parsed = parseRecoverList(pretty);
  eq('parse 多行格式化 JSON 对象: 条目', parsed.entries, [
    { name: 'a.mp4', pathHint: 'dir/a.mp4', size: 5 },
    { name: 'b.mp4', pathHint: 'dir/b.mp4', size: 0 },
  ]);
  eq('parse 多行格式化 JSON 对象: 无警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList(JSON.stringify([
    '目录/甲.mp4',
    { name: '乙.mp4', path: '目录/乙.mp4', size: 100 },
    { path: '目录/丙.mp4', size: '7' },
    { name: '丁.mp4' },
  ]));
  eq('parse 整段 JSON 数组: 条目', parsed.entries, [
    { name: '甲.mp4', pathHint: '目录/甲.mp4', size: 0 },
    { name: '乙.mp4', pathHint: '目录/乙.mp4', size: 100 },
    { name: '丙.mp4', pathHint: '目录/丙.mp4', size: 7 },
    { name: '丁.mp4', pathHint: '丁.mp4', size: 0 },
  ]);
  eq('parse 整段 JSON 数组: 无警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList('[\n  {"name":"a.mp4","path":"x/a.mp4"},\n  "x/b.mp4"\n]');
  eq('parse 多行 JSON 数组: 条目', parsed.entries, [
    { name: 'a.mp4', pathHint: 'x/a.mp4', size: 0 },
    { name: 'b.mp4', pathHint: 'x/b.mp4', size: 0 },
  ]);
  eq('parse 多行 JSON 数组: 无警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList([
    '# header',
    '正常文件.mp4',
    '{not-json',
    '{"name":"有效.mp4","size":1}',
    '{"name":"缺右括号.mp4"',
    '最后文件.mp4',
  ].join('\n'));
  eq('parse 非法 JSON 行: 跳过并保留其它条目', parsed.entries, [
    { name: '正常文件.mp4', pathHint: '正常文件.mp4', size: 0 },
    { name: '有效.mp4', pathHint: '有效.mp4', size: 1 },
    { name: '最后文件.mp4', pathHint: '最后文件.mp4', size: 0 },
  ]);
  eq('parse 非法 JSON 行: 中文警告含原始行号', parsed.warnings, [
    '第 3 行不是有效的 JSON 对象，已忽略',
    '第 5 行不是有效的 JSON 对象，已忽略',
  ]);
  check('parse 非法 JSON 行: 警告为中文且带行号', parsed.warnings[0].includes('第 3 行') && parsed.warnings[0].includes('已忽略'));
}

{
  const parsed = parseRecoverList('\uFEFF# 注释\r\n\r\n   \r\n  # 缩进注释\r\n\t影片.mp4 ltx  \r\n\r\n');
  eq('parse BOM/空行/注释: 仅保留内容行', parsed.entries, [{ name: '影片.mp4', pathHint: '影片.mp4', size: 0 }]);
  eq('parse BOM/空行/注释: 无警告', parsed.warnings, []);
  eq('parse BOM 后紧跟路径: name 不含 BOM', parseRecoverList('\uFEFFdir/a.mp4').entries, [{ name: 'a.mp4', pathHint: 'dir/a.mp4', size: 0 }]);
  eq('parse BOM 后紧跟整段 JSON: 可解析', parseRecoverList('\uFEFF{"files":["a.mp4"]}').entries, [{ name: 'a.mp4', pathHint: 'a.mp4', size: 0 }]);
}

{
  const parsed = parseRecoverList([
    'Dir/电影.mp4',
    'dir/电影.mp4',
    'Dir/电影.MP4',
    'dir1/同名.mp4',
    'dir2/同名.mp4',
    '{"name":"大小.mp4","path":"x/大小.mp4","size":10}',
    '{"name":"大小.mp4","path":"x/大小.mp4","size":20}',
    '{"name":"大小.mp4","path":"x/大小.mp4","size":10}',
  ].join('\n'));
  eq('parse 去重: 名称+路径(忽略大小写)+大小相同只留第一条', parsed.entries, [
    { name: '电影.mp4', pathHint: 'Dir/电影.mp4', size: 0 },
    { name: '同名.mp4', pathHint: 'dir1/同名.mp4', size: 0 },
    { name: '同名.mp4', pathHint: 'dir2/同名.mp4', size: 0 },
    { name: '大小.mp4', pathHint: 'x/大小.mp4', size: 10 },
    { name: '大小.mp4', pathHint: 'x/大小.mp4', size: 20 },
  ]);
}

{
  const parsed = parseRecoverList([
    '{"name":"a.mp4","size":123}',
    '{"name":"b.mp4","size":"456"}',
    '{"name":"c.mp4","size":" 789 "}',
    '{"name":"d.mp4","size":0}',
    '{"name":"e.mp4","size":-5}',
    '{"name":"f.mp4","size":"abc"}',
    '{"name":"g.mp4","size":null}',
    '{"name":"h.mp4","size":"Infinity"}',
    '{"name":"i.mp4","size":12.5}',
    '{"name":"j.mp4","size":"0"}',
    '{"name":"k.mp4","size":true}',
    '{"name":"l.mp4","size":"1e3"}',
  ].join('\n'));
  const sizes = {};
  for (const entry of parsed.entries) sizes[entry.name] = entry.size;
  eq('parse size: 数字/数字字符串保留，非法或非正数归 0', sizes, {
    'a.mp4': 123, 'b.mp4': 456, 'c.mp4': 789, 'd.mp4': 0, 'e.mp4': 0, 'f.mp4': 0,
    'g.mp4': 0, 'h.mp4': 0, 'i.mp4': 12.5, 'j.mp4': 0, 'k.mp4': 0, 'l.mp4': 1000,
  });
  eq('parse size: 12 条都保留', parsed.entries.length, 12);
}

{
  const parsed = parseRecoverList(['///', '{"name":"   "}', '{"name":"","path":""}', '   ', '# x', '{"path":"/"}'].join('\n'));
  eq('parse 空名称条目: 全部跳过', parsed.entries, []);
  eq('parse 空名称条目: 不产生警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList('{"name":"单条.mp4","path":"/v/单条.mp4","size":3}');
  eq('parse 单个 JSON 对象行: 回退行模式并识别', parsed.entries, [{ name: '单条.mp4', pathHint: '/v/单条.mp4', size: 3 }]);
  eq('parse 单个 JSON 对象行: 不产生警告', parsed.warnings, []);
}

{
  const parsed = parseRecoverList('a.mp4\n{"name":"b.mp4","size":2}');
  eq('parse 整段非合法 JSON: 回退行模式条目', parsed.entries, [
    { name: 'a.mp4', pathHint: 'a.mp4', size: 0 },
    { name: 'b.mp4', pathHint: 'b.mp4', size: 2 },
  ]);
  eq('parse 整段非合法 JSON: 回退过程不产生警告', parsed.warnings, []);
}

{
  eq('parse 空文本: 空结果', parseRecoverList(''), { entries: [], warnings: [] });
  eq('parse 仅注释空行: 空结果', parseRecoverList('# only\n\n  \n# comments'), { entries: [], warnings: [] });
  eq('parse {files:[]}: 空结果', parseRecoverList('{"files":[]}'), { entries: [], warnings: [] });
}

{
  const parsed = parseRecoverList(String.raw`{"name":"win.mp4","path":"D:\\下载\\影片.mp4 ltx","size":0}`);
  eq('parse JSON 对象 path: pathHint 保持原文', parsed.entries, [{ name: 'win.mp4', pathHint: 'D:\\下载\\影片.mp4 ltx', size: 0 }]);
}

/* ============================ 2. 匹配与排序 ============================ */

const rankingTree = {
  '': [
    folder('r-my', '我的资源'),
    folder('r-backup', '备份'),
    folder('r-a', 'a'),
    folder('r-b', 'b'),
    folder('r-mirror', '镜像'),
    folder('r-x', 'x'),
    folder('r-y', 'y'),
    folder('r-z', 'z'),
  ],
  'r-my': [folder('r-movie', '电影')],
  'r-movie': [folder('r-collection-1', '合集')],
  'r-collection-1': [file('c-01', '01.mp4', 100)],
  'r-backup': [
    file('b-01', '01.mp4', 100),
    file('b-02', '02.mp4', 500),
    file('b-03', '03.mp4', 10),
    file('b-win', 'win.mp4', 20),
  ],
  'r-a': [
    folder('r-a-heji', '合集'),
    file('a-dup', 'dup.mp4', 0),
    file('a-tie', 'tie.mp4', 0),
  ],
  'r-a-heji': [file('a-02', '02.mp4', 900)],
  'r-b': [folder('r-b-heji', '合集')],
  'r-b-heji': [file('b-02-c', '02.mp4', 500)],
  'r-mirror': [
    folder('r-mirror-heji', '合集'),
    file('m-03', '03.mp4', 10),
    file('m-win', 'win.mp4', 20),
  ],
  'r-mirror-heji': [file('m-02', '02.mp4', 999)],
  'r-x': [file('x-dup', 'dup.mp4', 0)],
  'r-y': [file('y-dup', 'dup.mp4', 0)],
  'r-z': [file('z-tie', 'tie.mp4', 0)],
};

const rankingEntries = [
  { name: '01.mp4', pathHint: '/vol1/1000/Downloads/我的资源/电影/合集/01.mp4', size: 0 },
  { name: '02.mp4', pathHint: '/data/镜像/合集/02.mp4', size: 500 },
  { name: 'dup.mp4', pathHint: '/data/dup.mp4', size: 0 },
  { name: '03.mp4', pathHint: '/data/镜像/03.mp4', size: 0 },
  { name: 'tie.mp4', pathHint: '/data/tie.mp4', size: 0 },
  { name: 'win.mp4', pathHint: 'D:\\下载\\镜像\\win.mp4', size: 0 },
  { name: 'none.mp4', pathHint: 'none.mp4', size: 0 },
];

{
  const paged = createPagedList(rankingTree, 2);
  const result = await scanRecoverMatches({ roots: [{ id: '', path: '' }], entries: rankingEntries, listFiles: paged.listFiles });
  const pathsOf = (index) => result.groups[index].candidates.map((candidate) => candidate.path);
  eq('ranking: 我的资源/电影/合集/01.mp4 排在 备份/01.mp4 之前', pathsOf(0), ['我的资源/电影/合集/01.mp4', '备份/01.mp4']);
  eq('ranking: 尾段优先于大小（镜像/合集/02.mp4 虽大小不符仍排第一）', pathsOf(1), ['镜像/合集/02.mp4', 'b/合集/02.mp4', 'a/合集/02.mp4', '备份/02.mp4']);
  check('ranking: 尾段相同时大小一致者优先（b 在 a 前，不计字典序）', pathsOf(1)[1] === 'b/合集/02.mp4' && pathsOf(1)[2] === 'a/合集/02.mp4', pathsOf(1));
  check('ranking: 无区分候选 → ambiguous=true，按 path.localeCompare 排序', result.groups[2].ambiguous === true && pathsOf(2).join('|') === 'a/dup.mp4|x/dup.mp4|y/dup.mp4', { ambiguous: result.groups[2].ambiguous, paths: pathsOf(2) });
  check('ranking: 尾段有区别 → ambiguous=false', result.groups[3].ambiguous === false && pathsOf(3).join('|') === '镜像/03.mp4|备份/03.mp4', { ambiguous: result.groups[3].ambiguous, paths: pathsOf(3) });
  check('ranking: 并列候选按 path.localeCompare 排序且 ambiguous=true', result.groups[4].ambiguous === true && pathsOf(4).join('|') === 'a/tie.mp4|z/tie.mp4', { ambiguous: result.groups[4].ambiguous, paths: pathsOf(4) });
  check('ranking: 清单 Windows 反斜杠路径仍按尾段匹配排序', pathsOf(5).join('|') === '镜像/win.mp4|备份/win.mp4' && result.groups[5].ambiguous === false, { ambiguous: result.groups[5].ambiguous, paths: pathsOf(5) });
  check('ranking: 无匹配条目为空且非 ambiguous', result.groups[6].candidates.length === 0 && result.groups[6].ambiguous === false && result.groups[6].entry === rankingEntries[6], result.groups[6]);
  eq('ranking: groups 与 entries 顺序对齐', result.groups.map((group) => group.entry.name), rankingEntries.map((entry) => entry.name));
  check('ranking: group.entry 为传入的同一对象', result.groups.every((group, index) => group.entry === rankingEntries[index]));
  assertSorted('ranking: 所有候选排序与 ambiguous 标记符合规则', result.groups);
}

/* ============================ 3. 扫描器（内存树 + 分页） ============================ */

const mainTree = {
  '': [
    folder('f-movies', '我的资源'),
    folder('f-backup', '备份'),
    folder('f-empty', '空文件夹'),
    file('file-root', '散落.mp4', 50),
    folder('f-ltx', '影片.mp4'),
  ],
  'f-movies': [folder('f-movie', '电影')],
  'f-movie': [
    folder('f-collection', '合集'),
    file('file-extra', '片尾.mp4', 400),
  ],
  'f-collection': [
    file('file-a1', '01.mp4', 1000),
    file('file-a2', '02.mp4', 2000),
    file('file-a3', '03.mp4 ltx', 300),
  ],
  'f-backup': [
    file('file-b1', '01.mp4', 1000),
    file('file-b2', '02.mp4', 1000),
    file('file-b3', '04.mp4', 600),
  ],
  'f-empty': [],
  'f-ltx': [file('file-in-ltx', 'readme.txt', 1)],
};

const mainText = [
  '# MODL-UNFINISHED-V1',
  '{"name":"01.mp4","path":"/vol1/1000/Downloads/我的资源/电影/合集/01.mp4","size":1000}',
  '{"name":"02.mp4","path":"/vol1/1000/Downloads/我的资源/电影/合集/02.mp4","size":2000}',
  '{"name":"03.mp4","path":"/vol1/1000/Downloads/03.mp4","size":0}',
  '{"name":"04.mp4","path":"备份/04.mp4","size":600}',
  '散落.mp4',
  '不存在.mp4',
  '/vol/影片.mp4',
].join('\n');

{
  const parsedEntries = parseRecoverList(mainText).entries;
  const paged = createPagedList(mainTree, 2);
  const progressLog = [];
  let activeCalls = 0;
  let maxActiveCalls = 0;
  const listFiles = async (parentId, pageToken) => {
    activeCalls += 1;
    maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
    try {
      return await paged.listFiles(parentId, pageToken);
    } finally {
      activeCalls -= 1;
    }
  };
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: parsedEntries,
    listFiles,
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  const pathsOf = (index) => result.groups[index].candidates.map((candidate) => candidate.path);
  eq('main: groups 与解析出的 entries 顺序对齐', result.groups.map((group) => group.entry), parsedEntries);
  check('main: group.entry 保持同一对象引用', result.groups.every((group, index) => group.entry === parsedEntries[index]));
  eq('main: 01.mp4 候选路径与排序', pathsOf(0), ['我的资源/电影/合集/01.mp4', '备份/01.mp4']);
  eq('main: 02.mp4 候选路径与排序', pathsOf(1), ['我的资源/电影/合集/02.mp4', '备份/02.mp4']);
  eq('main: 03.mp4 匹配带 ltx 后缀的网盘文件', pathsOf(2), ['我的资源/电影/合集/03.mp4 ltx']);
  eq('main: 04.mp4 候选路径', pathsOf(3), ['备份/04.mp4']);
  eq('main: 根目录散落文件候选路径', pathsOf(4), ['散落.mp4']);
  check('main: 无匹配条目为空', pathsOf(5).length === 0 && pathsOf(6).length === 0, [pathsOf(5), pathsOf(6)]);
  eq('main: 候选总量', result.groups.reduce((sum, group) => sum + group.candidates.length, 0), 7);
  check('main: 与文件同名的文件夹不会被当作文件候选', result.groups[6].candidates.length === 0 && result.groups[6].ambiguous === false, result.groups[6]);
  check('main: 候选保留原始 PikPakFile 对象', result.groups[0].candidates[0].file.id === 'file-a1' && result.groups[0].candidates[0].file.name === '01.mp4', result.groups[0].candidates[0].file);
  check('main: ambiguous 标记（匹配项均有明确区分或为空）', result.groups.every((group) => group.ambiguous === false), result.groups.map((group) => group.ambiguous));
  assertSorted('main: 所有候选按规则排序且 ambiguous 正确', result.groups);
  eq('main: cancelled=false', result.cancelled, false);
  eq('main: foldersScanned=7', result.foldersScanned, 7);
  eq('main: filesScanned=9', result.filesScanned, 9);
  eq('main: 每页回调 + 最终回调次数', progressLog.length, 12);
  eq('main: 最终进度等于返回计数', progressLog[progressLog.length - 1], { foldersScanned: 7, filesScanned: 9, matchedEntries: 5 });
  let monotonic = true;
  for (let i = 1; i < progressLog.length; i += 1) {
    const prev = progressLog[i - 1];
    const cur = progressLog[i];
    if (cur.foldersScanned < prev.foldersScanned || cur.filesScanned < prev.filesScanned || cur.matchedEntries < prev.matchedEntries) monotonic = false;
  }
  check('main: 进度单调不减', monotonic, progressLog);
  const tokensFor = (parentId) => paged.calls.filter((call) => call.parentId === parentId).map((call) => call.pageToken);
  eq('main: 根目录逐页跟随 next_page_token', tokensFor(''), ['', 'tok-2', 'tok-4']);
  eq('main: 合集文件夹分页', tokensFor('f-collection'), ['', 'tok-2']);
  eq('main: 备份文件夹分页', tokensFor('f-backup'), ['', 'tok-2']);
  eq('main: 调用总数（按页计）', paged.calls.length, 11);
  const parents = paged.calls.map((call) => call.parentId);
  const firstLevelTwo = parents.indexOf('f-movie');
  check('main: BFS 先扫完本层文件夹再进入下一层', paged.calls.slice(0, 3).every((call) => call.parentId === '') && ['f-movies', 'f-backup', 'f-empty', 'f-ltx'].every((id) => parents.lastIndexOf(id) < firstLevelTwo) && parents.indexOf('f-collection') > firstLevelTwo, parents);
  check('main: 并发不超过 3 且确实达到 3', maxActiveCalls === 3, maxActiveCalls);
}

{
  const paged = createPagedList(mainTree, 2);
  const entries = parseRecoverList(mainText).entries;
  const result = await scanRecoverMatches({
    roots: [{ id: 'f-collection', path: '我的资源/电影/合集' }],
    entries,
    listFiles: paged.listFiles,
  });
  eq('root 带路径前缀: 候选路径以给定前缀开头', result.groups.map((group) => group.candidates.map((c) => c.path)), [
    ['我的资源/电影/合集/01.mp4'],
    ['我的资源/电影/合集/02.mp4'],
    ['我的资源/电影/合集/03.mp4 ltx'],
    [], [], [], [],
  ]);
  eq('root 带路径前缀: 仅扫描该根文件夹（3 个文件分 2 页）', [result.foldersScanned, result.filesScanned, paged.calls.length], [1, 3, 2]);
  eq('root 带路径前缀: 页 token 从空串开始', paged.calls.map((call) => call.pageToken), ['', 'tok-2']);
}

/* ============================ 4. 并发 ============================ */

{
  const concTree = {
    '': [folder('c1', 'c1'), folder('c2', 'c2'), folder('c3', 'c3'), folder('c4', 'c4')],
    c1: [folder('c1-sub', '子'), file('c1-file', 'a.mp4', 1)],
    c2: [folder('c2-sub', '子'), file('c2-file', 'b.mp4', 2)],
    c3: [folder('c3-sub', '子'), file('c3-file', 'c.mp4', 3)],
    c4: [folder('c4-sub', '子'), file('c4-file', 'd.mp4', 4)],
    'c1-sub': [file('c1-sub-file', 'a-child.mp4', 11)],
    'c2-sub': [file('c2-sub-file', 'b-child.mp4', 12)],
    'c3-sub': [file('c3-sub-file', 'c-child.mp4', 13)],
    'c4-sub': [file('c4-sub-file', 'd-child.mp4', 14)],
  };
  const paged = createPagedList(concTree, 10);
  let active = 0;
  let maxActive = 0;
  const listFiles = async (parentId, pageToken) => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return await paged.listFiles(parentId, pageToken);
    } finally {
      active -= 1;
    }
  };
  const concEntries = [
    { name: 'a.mp4', pathHint: 'c1/a.mp4', size: 1 },
    { name: 'b.mp4', pathHint: 'c2/b.mp4', size: 2 },
    { name: 'c.mp4', pathHint: 'c3/c.mp4', size: 3 },
    { name: 'd.mp4', pathHint: 'c4/d.mp4', size: 4 },
    { name: 'a-child.mp4', pathHint: 'c1/子/a-child.mp4', size: 11 },
    { name: 'b-child.mp4', pathHint: 'c2/子/b-child.mp4', size: 12 },
    { name: 'c-child.mp4', pathHint: 'c3/子/c-child.mp4', size: 13 },
    { name: 'd-child.mp4', pathHint: 'c4/子/d-child.mp4', size: 14 },
  ];
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: concEntries,
    listFiles,
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  eq('concurrency: 8 个条目各自匹配到 1 个候选', result.groups.map((group) => group.candidates.length), [1, 1, 1, 1, 1, 1, 1, 1]);
  eq('concurrency: 候选路径含子文件夹前缀', result.groups.map((group) => group.candidates.map((c) => c.path)), [
    ['c1/a.mp4'], ['c2/b.mp4'], ['c3/c.mp4'], ['c4/d.mp4'],
    ['c1/子/a-child.mp4'], ['c2/子/b-child.mp4'], ['c3/子/c-child.mp4'], ['c4/子/d-child.mp4'],
  ]);
  check('concurrency: 最大并发恰为 3（不超限且真正并行）', maxActive <= 3 && maxActive === 3, maxActive);
  eq('concurrency: 计数', [result.foldersScanned, result.filesScanned, result.cancelled], [9, 8, false]);
  eq('concurrency: 最终进度', progressLog[progressLog.length - 1], { foldersScanned: 9, filesScanned: 8, matchedEntries: 8 });
  assertSorted('concurrency: 排序与 ambiguous 断言', result.groups);
}

/* ============================ 5. ltx / 文件夹 / 共享候选 / 去重 / 页数上限 ============================ */

{
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: [
      { name: '影片.mp4', pathHint: '影片.mp4', size: 0 },
      { name: '影片2.mp4 ltx', pathHint: '影片2.mp4 ltx', size: 0 },
      { name: '影片3.MP4 LTX', pathHint: '影片3.MP4 LTX', size: 0 },
    ],
    listFiles: async () => ({
      files: [
        file('l1', '影片.mp4 ltx', 1),
        file('l2', '影片2.mp4', 2),
        file('l3', '影片3.mp4 ltx ltx', 3),
      ],
      next_page_token: '',
    }),
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  eq('ltx: 网盘文件名带 ltx 后缀仍匹配清理后的条目名', result.groups.map((group) => group.candidates.map((c) => c.file.id)), [['l1'], ['l2'], ['l3']]);
  eq('ltx: 候选路径保留网盘原始文件名', result.groups.map((group) => group.candidates[0].path), ['影片.mp4 ltx', '影片2.mp4', '影片3.mp4 ltx ltx']);
  check('ltx: 单候选均非 ambiguous', result.groups.every((group) => group.ambiguous === false));
  eq('ltx: 最终进度 matchedEntries=3', progressLog[progressLog.length - 1], { foldersScanned: 1, filesScanned: 3, matchedEntries: 3 });
}

{
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: [{ name: '01.mp4', pathHint: '/x/01.mp4', size: 0 }],
    listFiles: async (parentId) => {
      if (parentId === '') {
        return {
          files: [
            { id: 'fold-01', name: '01.mp4', kind: 'drive#folder' },
            { id: 'file-01', name: '01.mp4', kind: 'drive#file', size: '5' },
          ],
          next_page_token: '',
        };
      }
      return { files: [], next_page_token: '' };
    },
  });
  eq('folder: 同名文件夹不作为候选，仅非文件夹文件入选', result.groups[0].candidates.map((c) => ({ id: c.file.id, path: c.path })), [{ id: 'file-01', path: '01.mp4' }]);
  eq('folder: 文件夹仍被继续遍历并计数', [result.foldersScanned, result.filesScanned, result.groups[0].ambiguous], [2, 1, false]);
}

{
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: 'r', path: 'dir' }],
    entries: [
      { name: '同名.mp4', pathHint: 'a/同名.mp4', size: 0 },
      { name: '同名.mp4 ltx', pathHint: 'b/同名.mp4', size: 7 },
    ],
    listFiles: async () => ({ files: [file('shared-id', '同名.mp4', 7)], next_page_token: '' }),
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  eq('shared: 多个条目共享同一文件候选', result.groups.map((group) => group.candidates.map((c) => ({ id: c.file.id, path: c.path }))), [
    [{ id: 'shared-id', path: 'dir/同名.mp4' }],
    [{ id: 'shared-id', path: 'dir/同名.mp4' }],
  ]);
  eq('shared: matchedEntries 按条目计数（同一文件计 2 条）', progressLog[progressLog.length - 1], { foldersScanned: 1, filesScanned: 1, matchedEntries: 2 });
}

{
  const result = await scanRecoverMatches({
    roots: [{ id: 'r1', path: 'R1' }, { id: 'r2', path: 'R2' }],
    entries: [{ name: 'dup.mp4', pathHint: 'R2/dup.mp4', size: 0 }],
    listFiles: async () => ({ files: [file('same-id', 'dup.mp4', 0)], next_page_token: '' }),
  });
  eq('dedupe: 同一 file.id 跨根只保留首个候选', result.groups[0].candidates.map((c) => c.path), ['R1/dup.mp4']);
  eq('dedupe: 两个文件夹都被扫描、文件各计一次', [result.foldersScanned, result.filesScanned], [2, 2]);
}

{
  const tokens = [];
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: [{ name: 'cap.mp4', pathHint: 'cap.mp4', size: 0 }],
    listFiles: async (parentId, pageToken) => {
      tokens.push(pageToken);
      return { files: [file('same-id', 'cap.mp4', 0)], next_page_token: 'still-more' };
    },
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  eq('cap: 单文件夹最多 100 页', [tokens.length, tokens[0], tokens[1], tokens[99]], [100, '', 'still-more', 'still-more']);
  eq('cap: 重复 file.id 只保留一个候选', result.groups[0].candidates.length, 1);
  eq('cap: 计数与最终进度回调数', [result.foldersScanned, result.filesScanned, result.cancelled, progressLog.length], [1, 100, false, 101]);
  eq('cap: 最终进度值', progressLog[100], { foldersScanned: 1, filesScanned: 100, matchedEntries: 1 });
}

/* ============================ 6. 取消 ============================ */

{
  let calls = 0;
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: 'root', path: 'dir' }],
    entries: [{ name: 'a.mp4', pathHint: 'a.mp4', size: 0 }],
    listFiles: async () => { calls += 1; return { files: [file('fa', 'a.mp4', 1)], next_page_token: '' }; },
    onProgress: (progress) => progressLog.push({ ...progress }),
    isCancelled: () => true,
  });
  eq('cancel: 一开始就取消则完全不请求', [calls, result.cancelled, result.foldersScanned, result.filesScanned], [0, true, 0, 0]);
  eq('cancel: 立即取消仍返回对齐的空 groups 与最终进度', [result.groups.length, result.groups[0].candidates.length, progressLog[progressLog.length - 1]], [1, 0, { foldersScanned: 0, filesScanned: 0, matchedEntries: 0 }]);
}

{
  let pageCancel = false;
  const pageCalls = [];
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: 'root', path: '' }],
    entries: [{ name: 'a.mp4', pathHint: 'a.mp4', size: 0 }, { name: 'b.mp4', pathHint: 'b.mp4', size: 0 }],
    listFiles: async (parentId, pageToken) => {
      pageCalls.push({ parentId, pageToken });
      if (!pageToken) {
        pageCancel = true;
        return { files: [file('fa', 'a.mp4', 1)], next_page_token: 'page-2' };
      }
      return { files: [file('fb', 'b.mp4', 2)], next_page_token: '' };
    },
    onProgress: (progress) => progressLog.push({ ...progress }),
    isCancelled: () => pageCancel,
  });
  eq('cancel: 分页之间取消，不再请求下一页', pageCalls.map((call) => call.pageToken), ['']);
  eq('cancel: 保留已返回页的候选并标记 cancelled', [result.cancelled, result.foldersScanned, result.filesScanned], [true, 1, 1]);
  eq('cancel: groups 对齐与部分结果', result.groups.map((group) => group.candidates.map((c) => c.path)), [['a.mp4'], []]);
  eq('cancel: 最终进度等于返回计数', progressLog[progressLog.length - 1], { foldersScanned: 1, filesScanned: 1, matchedEntries: 1 });
}

{
  const cancelTree = {
    k1: [file('kf1', 'm1.mp4', 1)],
    k2: [file('kf2', 'm2.mp4', 2)],
    k3: [file('kf3', 'm3.mp4', 3)],
    k4: [file('kf4', 'm4.mp4', 4)],
  };
  const paged = createPagedList(cancelTree, 10);
  let cancelFlag = false;
  const called = [];
  const progressLog = [];
  const cancelEntries = [
    { name: 'm1.mp4', pathHint: 'k1/m1.mp4', size: 1 },
    { name: 'm2.mp4', pathHint: 'k2/m2.mp4', size: 2 },
    { name: 'm3.mp4', pathHint: 'k3/m3.mp4', size: 3 },
    { name: 'm4.mp4', pathHint: 'k4/m4.mp4', size: 4 },
  ];
  const result = await scanRecoverMatches({
    roots: [{ id: 'k1', path: 'k1' }, { id: 'k2', path: 'k2' }, { id: 'k3', path: 'k3' }, { id: 'k4', path: 'k4' }],
    entries: cancelEntries,
    listFiles: async (parentId, pageToken) => {
      called.push(parentId);
      return paged.listFiles(parentId, pageToken);
    },
    onProgress: (progress) => {
      progressLog.push({ ...progress });
      if (progress.foldersScanned >= 3) cancelFlag = true;
    },
    isCancelled: () => cancelFlag,
  });
  check('cancel: 取消后同一批尚未开始的文件夹不再请求', called.join(',') === 'k1,k2,k3', called);
  eq('cancel: 返回 cancelled=true 且保留已找到候选', [result.cancelled, result.foldersScanned, result.filesScanned, result.groups.length], [true, 3, 3, 4]);
  eq('cancel: groups 仍按 entries 顺序对齐，部分匹配部分缺失', result.groups.map((group) => group.candidates.map((c) => c.path)), [
    ['k1/m1.mp4'], ['k2/m2.mp4'], ['k3/m3.mp4'], [],
  ]);
  eq('cancel: 最终进度等于返回计数', progressLog[progressLog.length - 1], { foldersScanned: 3, filesScanned: 3, matchedEntries: 3 });
  assertSorted('cancel: 部分候选仍已排序且 ambiguous 正确', result.groups);
}

{
  const stopTree = {
    '': [folder('s1', 's1'), folder('s2', 's2')],
    s1: [file('sf1', 'x.mp4', 1)],
    s2: [file('sf2', 'y.mp4', 2)],
  };
  const paged = createPagedList(stopTree, 10);
  let stopFlag = false;
  const called = [];
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [{ id: '', path: '' }],
    entries: [{ name: 'x.mp4', pathHint: 's1/x.mp4', size: 1 }, { name: 'y.mp4', pathHint: 's2/y.mp4', size: 2 }],
    listFiles: async (parentId, pageToken) => {
      called.push(parentId);
      return paged.listFiles(parentId, pageToken);
    },
    onProgress: (progress) => {
      progressLog.push({ ...progress });
      if (progress.foldersScanned >= 1) stopFlag = true;
    },
    isCancelled: () => stopFlag,
  });
  eq('cancel: onProgress 触发取消后不再开始下一层文件夹', called, ['']);
  eq('cancel: 下一层未扫描，cancelled=true 且结果对齐', [result.cancelled, result.foldersScanned, result.filesScanned, result.groups.length], [true, 1, 0, 2]);
  eq('cancel: 最终进度', progressLog[progressLog.length - 1], { foldersScanned: 1, filesScanned: 0, matchedEntries: 0 });
}

/* ============================ 7. 异常传播 / 空 roots ============================ */

{
  let caught = null;
  try {
    await scanRecoverMatches({
      roots: [{ id: 'root', path: '' }],
      entries: [{ name: 'a.mp4', pathHint: 'a.mp4', size: 0 }],
      listFiles: async (parentId) => {
        if (parentId === 'root') return { files: [folder('bad', 'bad')], next_page_token: '' };
        throw new Error('listFiles boom');
      },
    });
  } catch (error) {
    caught = error;
  }
  check('error: listFiles 拒绝向上传播', caught instanceof Error && caught.message === 'listFiles boom', caught && caught.message);
}

{
  let caught = null;
  try {
    await scanRecoverMatches({
      roots: [{ id: 'r1', path: '' }, { id: 'r2', path: '' }],
      entries: [],
      listFiles: async (parentId) => {
        if (parentId === 'r1') throw new Error('err-one');
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw new Error('err-two');
      },
    });
  } catch (error) {
    caught = error;
  }
  check('error: 多个并发失败时抛出最先发生的错误', caught instanceof Error && caught.message === 'err-one', caught && caught.message);
}

{
  const progressLog = [];
  const result = await scanRecoverMatches({
    roots: [],
    entries: [{ name: 'a.mp4', pathHint: 'a.mp4', size: 0 }],
    listFiles: async () => { throw new Error('should not be called'); },
    onProgress: (progress) => progressLog.push({ ...progress }),
  });
  eq('empty: 无 roots 返回空结果与对齐的空 groups', [result.cancelled, result.foldersScanned, result.filesScanned, result.groups.length, result.groups[0].candidates.length], [false, 0, 0, 1, 0]);
  eq('empty: 最终进度仍回调', progressLog, [{ foldersScanned: 0, filesScanned: 0, matchedEntries: 0 }]);
}

{
  // 子文件夹/指定文件夹扫描：起点文件夹自身不进入 candidate.path（防止发送时多出 /xm 前缀）
  eq('roots: current 只保留 id 且 path 为空', recoverScanRoots({ scope: 'current', currentFolderId: 'xm-id', pickedFolderId: 'ignored' }), [{ id: 'xm-id', path: '' }]);
  eq('roots: custom 使用所选文件夹 id 且 path 为空', recoverScanRoots({ scope: 'custom', currentFolderId: 'c', pickedFolderId: 'p' }), [{ id: 'p', path: '' }]);
  eq('roots: all 使用网盘根', recoverScanRoots({ scope: 'all', currentFolderId: 'xm', pickedFolderId: 'p' }), [{ id: '', path: '' }]);
  const relResult = await scanRecoverMatches({
    roots: recoverScanRoots({ scope: 'current', currentFolderId: 'xm' }),
    entries: [{ name: 'a.mp4', pathHint: '/vol/美味/xm/合集/a.mp4', size: 0 }],
    listFiles: async (parentId) => (parentId === 'xm' ? { files: [folder('sub', '合集')] } : { files: [file('a', 'a.mp4', 5)] }),
  });
  eq('roots: 在 /xm 内扫描时保存路径相对 /xm，不含 xm/ 前缀', relResult.groups[0].candidates.map((c) => c.path), ['合集/a.mp4']);
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
