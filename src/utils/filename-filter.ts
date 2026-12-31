/**
 * 发送前的文件名屏蔽词过滤。
 *
 * 默认词来自用户给的三个示例标题（台湾uu美少女直播… / 社 區 最 新 情 報… /
 * 新 片 首 發 每 天 更 新 同 步 日 韓…）。匹配前统一做：
 *  - NFKC + 小写
 *  - 常见繁体字转简体
 *  - 只保留汉字（忽略空格、标点、数字和插在中文里的字母）
 * 因此「社 區 最 新 情 報.mp4」能命中「社区最新情报」。只做前端列表剔除，不删网盘文件。
 *
 * 另外自动识别文件名里夹带的域名（如 `x u u 6 2 . c o m.mp4`、
 * `妹妹在精彩表演 哥哥快来大饱眼福uuc82.com_2.mp4`）：先去掉域名内部的分隔空格 / 标点，
 * 再按常见域名后缀匹配，命中即按该域名剔除。
 */

const TRADITIONAL_TO_SIMPLIFIED: Record<string, string> = {
  '區': '区', '報': '报', '發': '发', '韓': '韩', '臺': '台', '灣': '湾',
  '會': '会', '訊': '讯', '資': '资', '與': '与', '為': '为', '個': '个',
  '們': '们', '這': '这', '來': '来', '說': '说', '時': '时', '間': '间',
  '體': '体', '驗': '验', '電': '电', '話': '话', '號': '号', '碼': '码',
  '網': '网', '頁': '页', '視': '视', '頻': '频', '傳': '传', '統': '统',
  '畫': '画', '質': '质', '選': '选', '擇': '择', '載': '载', '連': '连',
  '結': '结', '線': '线', '戲': '戏', '劇': '剧', '國': '国', '際': '际',
  '華': '华', '語': '语', '愛': '爱', '處': '处', '點': '点', '機': '机', '動': '动',
};

/** 用户给的 3 个示例标题（原样保留，供筛选说明和测试使用） */
export const FILENAME_BLOCK_EXAMPLES = [
  '台湾uu美少女直播 20年信誉保证服务全球.mp4',
  '社 區 最 新 情 報.mp4',
  '新 片 首 發 每 天 更 新 同 步 日 韓.mp4',
];

/** 默认屏蔽词：从示例里的中文片段提取，并加入用户反馈漏网的通用标题；界面里可继续增删 */
export const DEFAULT_FILENAME_BLOCK_TERMS = [
  '台湾uu美少女直播',
  '美少女直播',
  '20年信誉保证服务全球',
  '信誉保证服务全球',
  '信誉保证',
  '社区最新情报',
  '最新情报',
  '新片首发',
  '新片首发每天更新同步日韩',
  '每天更新同步日韩',
  '同步日韩',
  '有趣的小视频',
];

export const DEFAULT_FILENAME_BLOCK_TERMS_TEXT = DEFAULT_FILENAME_BLOCK_TERMS.join('\n');

/** 常见域名后缀（小写）；用于识别文件名里夹带的网址 */
const DOMAIN_TLD_PATTERN =
  'com|net|org|cn|cc|tv|xyz|top|vip|club|site|online|info|icu|buzz|shop|store|link|live|fun|pro|io|me|co|la|biz|app|wang|ink|life|world|pub|space|website|tech|host|press|art|fit|bond|cfd|sbs|cyou|bar|rest|run|lol|click|work|today|news|rocks|win|bid|loan|download|stream|men|date|review|party|racing|science|faith|accountant|trade|guru|ninja|email|support|solutions|services|agency|digital|media|studio|design|photo|pics|video|watch|finance|gives|deals|coupons|chat|social|network|systems|computer|technology|cloud|dev|ai|gg|to|sh|ly|be|it|us|uk|jp|kr|tw|hk|sg|my|de|fr|ru|in';

const DOMAIN_RE = new RegExp(
  '(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:' + DOMAIN_TLD_PATTERN + ')(?![a-z0-9])',
  'i',
);

/**
 * 识别文件名里夹带的域名；返回规范化的域名（小写、去空格），没有返回空串。
 * 支持 `x u u 6 2 . c o m` 这种字母间插空格、以及 `uuc82.com_2` 这种夹在标题里的写法。
 */
export function matchDomainInFilename(name: string): string {
  if (!name) return '';
  const normalized = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[。｡]/g, '.')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  const dotted = normalized.replace(/\s*\.\s*/g, '.');
  const spaced = dotted.match(DOMAIN_RE);
  if (spaced) return spaced[0];
  const compact = dotted.replace(/\s+/g, '');
  const packed = compact.match(DOMAIN_RE);
  return packed ? packed[0] : '';
}

/** 把文件名 / 屏蔽词压成只含简体汉字的匹配键 */
export function normalizeFilenameForFilter(value: string): string {
  if (!value) return '';
  let out = '';
  for (const ch of value.normalize('NFKC').toLowerCase()) {
    const simplified = TRADITIONAL_TO_SIMPLIFIED[ch] || ch;
    if (/^\p{Script=Han}$/u.test(simplified)) out += simplified;
  }
  return out;
}

/** 按换行 / 中英文逗号 / 分号拆分屏蔽词；空白与重复项忽略 */
export function parseBlockTerms(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(text || '').split(/[\r\n,，;；]+/)) {
    const term = raw.trim();
    const key = normalizeFilenameForFilter(term);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(term);
  }
  return out;
}

/** 文件名命中哪个屏蔽词；没有命中返回空串 */
export function matchBlockedName(name: string, terms: readonly string[]): string {
  const domain = matchDomainInFilename(name);
  if (domain) return domain;
  const nameKey = normalizeFilenameForFilter(name);
  if (!nameKey) return '';
  for (const term of terms) {
    const termKey = normalizeFilenameForFilter(term);
    if (termKey && nameKey.includes(termKey)) return term;
  }
  return '';
}

export function isBlockedName(name: string, terms: readonly string[]): boolean {
  return Boolean(matchBlockedName(name, terms));
}
