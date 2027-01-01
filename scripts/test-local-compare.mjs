// Run with: node scripts/test-local-compare.mjs (from PikPakWeb/). Node 24 native TS stripping.
import assert from 'node:assert/strict';
import { parseLocalFileList, diffLocalWithCloud, scanLocalCompare } from '../src/utils/local-compare.ts';

let passed = 0;
function check(label, fn) { fn(); passed += 1; console.log('PASS ' + label); }

const MODL_LIST = [
  '# MODL-LOCAL-FILES-V1',
  '# exportedAt: 2027-01-01T10:00:00.000Z',
  '# root: /vol1/1000/Common/美味',
  '# files: 3',
  '{"name":"a.mp4","path":"/vol1/1000/Common/美味/合集/a.mp4","size":123}',
  '{"name":"b.mp4 LTX","path":"/vol1/1000/Common/美味/合集/b.mp4 LTX","size":456}',
  '{"name":"c.mp4","path":"/vol1/1000/Common/美味/c.mp4","size":0}',
].join('\n');

check('parse MoDL local list: header detected, names kept verbatim', () => {
  const parsed = parseLocalFileList(MODL_LIST);
  assert.equal(parsed.hasHeader, true);
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.entries.length, 3);
  assert.deepEqual(parsed.entries[0], { name: 'a.mp4', pathHint: '/vol1/1000/Common/美味/合集/a.mp4', size: 123 });
  assert.equal(parsed.entries[1].name, 'b.mp4 LTX');
  assert.equal(parsed.entries[1].pathHint, '/vol1/1000/Common/美味/合集/b.mp4 LTX');
  assert.equal(parsed.entries[1].size, 456);
});
check('parse plain path lines and CRLF', () => {
  const parsed = parseLocalFileList('\uFEFFD:\\下载\\合集\\a.mp4 LTX\r\n\r\n# note\n/b/c.mp4\n');
  assert.equal(parsed.hasHeader, false);
  assert.deepEqual(parsed.entries, [
    { name: 'a.mp4 LTX', pathHint: 'D:/下载/合集/a.mp4 LTX', size: 0 },
    { name: 'c.mp4', pathHint: '/b/c.mp4', size: 0 },
  ]);
});
check('parse whole JSON array and dedupe identical items', () => {
  const parsed = parseLocalFileList(JSON.stringify([
    { name: 'a.mp4', path: '/x/a.mp4', size: 2 },
    { name: 'a.mp4', path: '/x/a.mp4', size: 2 },
    { path: '/y/b.mp4 LTX' },
  ]));
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].name, 'a.mp4');
  assert.deepEqual(parsed.entries[1], { name: 'b.mp4 LTX', pathHint: '/y/b.mp4 LTX', size: 0 });
});
check('parse malformed JSON line adds warning and ignores comments', () => {
  const parsed = parseLocalFileList('# MODL-LOCAL-FILES-V1\n{"name":\n\n{bad}\n');
  assert.equal(parsed.entries.length, 0);
  assert.equal(parsed.warnings.length, 2);
  assert.equal(parseLocalFileList('').entries.length, 0);
});

function cloud(name, path, size = 0) {
  return { file: { id: path, name, kind: 'drive#file', size: String(size) }, path };
}
function local(name, pathHint, size = 0) {
  return { name, pathHint, size };
}

check('diff: exact matches, cloud-only and local-only', () => {
  const clouds = [cloud('a.mp4', '合集/a.mp4'), cloud('x.mp4', 'x.mp4'), cloud('c.mp4', '合集/c.mp4')];
  const locals = [local('a.mp4', '/vol/美味/合集/a.mp4'), local('x.mp4', '/vol/美味/x.mp4'), local('d.mp4', '/vol/美味/d.mp4')];
  const diff = diffLocalWithCloud(locals, clouds);
  assert.equal(diff.matched.length, 2);
  assert.equal(diff.matched.some((pair) => pair.ltxMapped), false);
  assert.deepEqual(diff.cloudOnly.map((item) => item.path), ['合集/c.mp4']);
  assert.deepEqual(diff.localOnly.map((item) => item.pathHint), ['/vol/美味/d.mp4']);
});
check('diff: trailing LTX maps both cloud-extra and local-extra forms', () => {
  const clouds = [
    cloud('a.mp4 LTX', '合集/a.mp4 LTX'),
    cloud('b.mp4', '合集/b.mp4'),
    cloud('c.mp4.ltx', 'c.mp4.ltx'),
    cloud('d.MP4 LTX', 'd.MP4 LTX'),
    cloud('e.mp4', 'e.mp4'),
  ];
  const locals = [
    local('a.mp4', '/vol/美味/合集/a.mp4'),
    local('b.mp4 LTX', '/vol/美味/合集/b.mp4 LTX'),
    local('c.mp4', '/vol/美味/c.mp4'),
    local('d.mp4', '/vol/美味/d.mp4'),
    local('e.MP4', '/vol/美味/e.MP4'),
  ];
  const diff = diffLocalWithCloud(locals, clouds);
  assert.equal(diff.cloudOnly.length, 0);
  assert.equal(diff.localOnly.length, 0);
  assert.equal(diff.matched.length, 5);
  assert.equal(diff.ltxMapped.length, 4);
  const byLocal = Object.fromEntries(diff.matched.map((pair) => [pair.local.name, pair]));
  assert.equal(byLocal['a.mp4'].ltxMapped, true);
  assert.equal(byLocal['b.mp4 LTX'].ltxMapped, true);
  assert.equal(byLocal['c.mp4'].ltxMapped, true);
  assert.equal(byLocal['d.mp4'].ltxMapped, true);
  assert.equal(byLocal['e.MP4'].ltxMapped, false);
});
check('diff: LTX inside the basename is not mapped away', () => {
  const diff = diffLocalWithCloud(
    [local('x.mp4', '/vol/x.mp4'), local('y_LTX.mp4', '/vol/y_LTX.mp4')],
    [cloud('x_LTX.mp4', 'x_LTX.mp4'), cloud('y_LTX.mp4', 'y_LTX.mp4')],
  );
  assert.deepEqual(diff.cloudOnly.map((item) => item.file.name), ['x_LTX.mp4']);
  assert.deepEqual(diff.localOnly.map((item) => item.name), ['x.mp4']);
  assert.equal(diff.matched.length, 1);
  assert.equal(diff.matched[0].ltxMapped, false);
});
check('diff: duplicate names map one-to-one and prefer matching path suffix', () => {
  const diff = diffLocalWithCloud(
    [local('x.mp4', '/l/a/x.mp4'), local('x.mp4', '/l/b/x.mp4')],
    [cloud('x.mp4', 'b/x.mp4')],
  );
  assert.equal(diff.matched.length, 1);
  assert.equal(diff.matched[0].local.pathHint, '/l/b/x.mp4');
  assert.deepEqual(diff.localOnly.map((item) => item.pathHint), ['/l/a/x.mp4']);

  const dupCloud = diffLocalWithCloud(
    [local('x.mp4', '/l/a/x.mp4')],
    [cloud('x.mp4', 'a/x.mp4'), cloud('x.mp4', 'b/x.mp4')],
  );
  assert.equal(dupCloud.matched.length, 1);
  assert.equal(dupCloud.matched[0].cloud.path, 'a/x.mp4');
  assert.deepEqual(dupCloud.cloudOnly.map((item) => item.path), ['b/x.mp4']);
});
check('diff: LTX-mapped pair still gets trailing path score', () => {
  const diff = diffLocalWithCloud(
    [local('x.mp4', '/vol/美味/合集/x.mp4')],
    [cloud('x.mp4 LTX', '合集/x.mp4 LTX')],
  );
  assert.equal(diff.matched.length, 1);
  assert.equal(diff.matched[0].ltxMapped, true);
  assert.ok(diff.matched[0].trailing >= 2, 'trailing=' + diff.matched[0].trailing);
});

function tree() {
  return {
    '': {
      files: [
        { id: 'f1', name: '合集', kind: 'drive#folder' },
        { id: 'r1', name: 'root1.mp4', kind: 'drive#file', size: '10' },
      ],
    },
    f1: {
      files: [
        { id: 'a1', name: 'a.mp4', kind: 'drive#file', size: '5' },
        { id: 'b1', name: 'b.mp4 LTX', kind: 'drive#file', size: '6' },
        { id: 'c1', name: 'c.mp4', kind: 'drive#file', size: '7' },
        { id: 'h1', name: '.hidden', kind: 'drive#file', size: '1' },
        { id: 't1', name: 'Thumbs.db', kind: 'drive#file', size: '1' },
      ],
    },
  };
}
const listFiles = async (parentId) => tree()[parentId] || { files: [] };

// Async scan tests.
async function run() {
  const locals = parseLocalFileList([
    '# MODL-LOCAL-FILES-V1',
    '{"name":"root1.mp4","path":"/vol/share/root1.mp4","size":10}',
    '{"name":"a.mp4","path":"/vol/share/合集/a.mp4","size":5}',
    '{"name":"b.mp4","path":"/vol/share/合集/b.mp4","size":6}',
    '{"name":"d.mp4","path":"/vol/share/d.mp4","size":8}',
  ].join('\n')).entries;
  const progress = [];
  const result = await scanLocalCompare({
    roots: [{ id: '', path: '' }],
    localEntries: locals,
    listFiles,
    onProgress: (next) => progress.push(next),
  });
  assert.equal(result.cancelled, false);
  assert.equal(result.foldersScanned, 2);
  assert.equal(result.filesScanned, 6);
  assert.equal(result.cloudCount, 4);
  assert.equal(result.localCount, 4);
  assert.equal(result.matched.length, 3);
  assert.equal(result.ltxMapped.length, 1);
  assert.equal(result.ltxMapped[0].cloud.path, '合集/b.mp4 LTX');
  assert.equal(result.ltxMapped[0].local.name, 'b.mp4');
  assert.deepEqual(result.cloudOnly.map((item) => item.path), ['合集/c.mp4']);
  assert.deepEqual(result.localOnly.map((item) => item.pathHint), ['/vol/share/d.mp4']);
  assert.ok(progress.length > 0);
  assert.equal(progress[progress.length - 1].filesScanned, 6);
  console.log('PASS scan: collects cloud files, maps LTX and reports gaps');
  passed += 1;

  const cancelled = await scanLocalCompare({
    roots: [{ id: '', path: '' }],
    localEntries: locals,
    listFiles,
    isCancelled: () => true,
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.cloudCount, 0);
  assert.equal(cancelled.localOnly.length, 4);
  console.log('PASS scan: cancellation returns partial result');
  passed += 1;

  await assert.rejects(
    () => scanLocalCompare({
      roots: [{ id: '', path: '' }],
      localEntries: locals,
      listFiles: async () => { throw new Error('list failed'); },
    }),
    /list failed/,
  );
  console.log('PASS scan: list errors propagate');
  passed += 1;

  console.log(passed + ' tests passed');
}

await run();
