// 离线测试：批量发送文件名后缀里的 LTX 附注清洗（例：'影片.mp4 ltx' -> '影片.mp4'）
import { stripLtxSuffix, stripLtxSuffixFromPath } from '../src/utils/filename-clean.ts';

let pass = 0;
const fails = [];
function check(name, actual, expected) {
  if (actual === expected) { pass += 1; console.log('PASS ' + name); }
  else { fails.push(name + ' -> expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); console.log('FAIL ' + name + ' -> expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual)); }
}

const cases = [
  ['用户示例: .mp4 ltx', '影片.mp4 ltx', '影片.mp4'],
  ['大写: .MP4 LTX', '影片.MP4 LTX', '影片.MP4'],
  ['点分隔: .mp4.ltx', '影片.mp4.ltx', '影片.mp4'],
  ['点分隔大写: .MP4.LTX', '影片.MP4.LTX', '影片.MP4'],
  ['粘连: .mp4LTX', '影片.mp4LTX', '影片.mp4'],
  ['下划线: .mp4_LTX', '影片.mp4_LTX', '影片.mp4'],
  ['连字符: .mp4-Ltx', '影片.mp4-Ltx', '影片.mp4'],
  ['尾部空白与全角空格', '影片.mp4  LTX  ', '影片.mp4'],
  ['多次附注: ltx ltx', '影片.mp4 ltx ltx', '影片.mp4'],
  ['全角空格分隔', '影片.mp4　ltx', '影片.mp4'],
  ['普通文件不动', '影片.mp4', '影片.mp4'],
  ['主体里的 LTX 不动', 'LTX 系列.mp4', 'LTX 系列.mp4'],
  ['中间 ltx 不动', '影片 ltx 预告.mp4', '影片 ltx 预告.mp4'],
  ['ltx 后还有文字不动', '影片.mp4 ltx 1080p', '影片.mp4 ltx 1080p'],
  ['中间 .ltx 不动', '影片.ltx.mp4', '影片.ltx.mp4'],
  ['只有 ltx 后缀时去掉该段', '影片.ltx', '影片'],
  ['空字符串', '', ''],
];
for (const [label, input, expected] of cases) check(label, stripLtxSuffix(input), expected);

check('路径: 只清最后一段', stripLtxSuffixFromPath('合集 LTX/影片.mp4 ltx'), '合集 LTX/影片.mp4');
check('路径: 大写', stripLtxSuffixFromPath('合集/影片.MP4.LTX'), '合集/影片.MP4');
check('路径: 无目录同文件名', stripLtxSuffixFromPath('影片.mp4 ltx'), '影片.mp4');
check('幂等', stripLtxSuffix('影片.mp4 ltx ltx'), stripLtxSuffix(stripLtxSuffix('影片.mp4 ltx')));

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
