// 离线测试：发送前文件名屏蔽词过滤（示例、空格/繁体/插字容错、避免误伤）
import {
  DEFAULT_FILENAME_BLOCK_TERMS,
  DEFAULT_FILENAME_BLOCK_TERMS_TEXT,
  FILENAME_BLOCK_EXAMPLES,
  isBlockedName,
  matchBlockedName,
  normalizeFilenameForFilter,
  parseBlockTerms,
} from '../src/utils/filename-filter.ts';

let pass = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass += 1; console.log('PASS ' + name); }
  else { fails.push(name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); console.log('FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); }
}

for (const sample of FILENAME_BLOCK_EXAMPLES) {
  const hit = matchBlockedName(sample, DEFAULT_FILENAME_BLOCK_TERMS);
  check('用户示例命中: ' + sample, Boolean(hit), hit);
}

check('空格繁体：社 區 最 新 情 報', isBlockedName('社 區 最 新 情 報.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('繁体无空格：社區最新情報', isBlockedName('社區最新情報.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('简体：社区最新情报', isBlockedName('社区最新情报.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('全角空格和标点、繁体', isBlockedName('新　片，首・發 每 天 更 新 同 步 日 韓.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('数字和字母插字', isBlockedName('台 灣 123 uu 美 少 女 直 播 20 年 信 譽 保 證 服 務 全 球.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('仅含“新片首发”也命中', isBlockedName('新片首发.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('仅含“同步日韩”也命中', isBlockedName('同步日韩.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('仅含“信誉保证”也命中', isBlockedName('信誉保证.mp4', DEFAULT_FILENAME_BLOCK_TERMS));

check('普通文件：根目录说明.pdf 不误伤', !isBlockedName('根目录说明.pdf', DEFAULT_FILENAME_BLOCK_TERMS));
check('普通文件：素材包.zip 不误伤', !isBlockedName('素材包.zip', DEFAULT_FILENAME_BLOCK_TERMS));
check('普通文件：2026 年度更新说明.pdf 不误伤', !isBlockedName('2026 年度更新说明.pdf', DEFAULT_FILENAME_BLOCK_TERMS));
check('普通文件：台湾旅行攻略.mp4 不误伤', !isBlockedName('台湾旅行攻略.mp4', DEFAULT_FILENAME_BLOCK_TERMS));
check('普通文件：社区活动通知.txt 不误伤', !isBlockedName('社区活动通知.txt', DEFAULT_FILENAME_BLOCK_TERMS));

check('归一化：示例1', normalizeFilenameForFilter('台湾uu美少女直播 20年信誉保证服务全球.mp4') === '台湾美少女直播年信誉保证服务全球');
check('归一化：示例2', normalizeFilenameForFilter('社 區 最 新 情 報.mp4') === '社区最新情报');
check('归一化：示例3', normalizeFilenameForFilter('新 片 首 發 每 天 更 新 同 步 日 韓.mp4') === '新片首发每天更新同步日韩');
check('归一化：只留汉字', normalizeFilenameForFilter('A1 新 片-首_發!!.mkv') === '新片首发', normalizeFilenameForFilter('A1 新 片-首_發!!.mkv'));

const parsed = parseBlockTerms(' 台湾 \n\n台湾, 社区最新情报；新片首发 \n');
check('解析：去空行/去重/支持逗号分号', parsed.length === 3 && parsed[0] === '台湾' && parsed[1] === '社区最新情报' && parsed[2] === '新片首发', parsed);
check('解析：纯英文词不会成为空匹配键', parseBlockTerms('abc\n台湾').length === 1);
check('默认词文本解析数量一致', parseBlockTerms(DEFAULT_FILENAME_BLOCK_TERMS_TEXT).length === DEFAULT_FILENAME_BLOCK_TERMS.length);

const custom = parseBlockTerms('新片首发\n美少女直播');
check('自定义词命中', matchBlockedName('【新片首发】合集.mp4', custom) === '新片首发');
check('未命中返回空串', matchBlockedName('根目录说明.pdf', custom) === '');
check('空词表不命中', !isBlockedName(FILENAME_BLOCK_EXAMPLES[0], []));

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.error(fails.join('\n')); process.exit(1); }
