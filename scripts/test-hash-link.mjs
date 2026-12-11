// 秒传链接编解码断言：只测纯函数，不连浏览器和上游。
import { encodeHashLink, parseHashLink } from '../src/utils/hashLink.ts';

let pass = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('PASS ' + name);
  } else {
    fails.push(name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
    console.log('FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
  }
}

const HASH = 'E4FD35B64AC2DB139428A0B9F172068E97DF50E4';
const NAME = '根目录说明.pdf';
const sample = { hash: HASH, size: '6685', name: NAME };

/* 1. 本站链接往返，文件名里的中文和空格都要保住 */
{
  const link = encodeHashLink(sample);
  const parsed = parseHashLink(link);
  check('encode: 协议和参数齐全', link.startsWith('pikpak-edge://import?') && link.includes('hash=' + HASH), { link });
  check('roundtrip: hash 大写归一', parsed.ok && parsed.value.hash === HASH, parsed);
  check('roundtrip: 字节大小', parsed.ok && parsed.value.size === '6685', parsed);
  check('roundtrip: 中文文件名', parsed.ok && parsed.value.name === NAME, parsed);
}

/* 2. 从聊天软件里复制时常带前后说明文字 */
{
  const text = '  ' + encodeHashLink(sample) + '  复制这段 ';
  const parsed = parseHashLink(text);
  check('夹带说明文字也能认出链接', parsed.ok && parsed.value.hash === HASH, parsed);
}

/* 3. http(s) 链接兼容（别的站点导出的参数名） */
{
  const parsed = parseHashLink('https://example.com/s/abc?gcid=' + HASH + '&file_size=1024&filename=%E6%B5%8B%E8%AF%95.txt');
  check('http 链接: gcid/file_size/filename', parsed.ok && parsed.value.size === '1024' && parsed.value.name === '测试.txt', parsed);
}

/* 4. JSON 对象 */
{
  const parsed = parseHashLink(JSON.stringify({ hash: HASH.toLowerCase(), size: 2048, name: 'json.txt' }));
  check('JSON: 小写 hash 自动统一', parsed.ok && parsed.value.hash === HASH && parsed.value.size === '2048', parsed);
}

/* 5. 竖线和空格两种手抄格式 */
{
  const pipe = parseHashLink(HASH + '|1.5GB|电影.mkv');
  check('竖线: 1.5GB 换算成字节', pipe.ok && pipe.value.size === '1610612736' && pipe.value.name === '电影.mkv', pipe);
  const spaced = parseHashLink(HASH + ' 6685 根目录说明.pdf');
  check('空格: hash size name', spaced.ok && spaced.value.size === '6685' && spaced.value.name === NAME, spaced);
}

/* 6. 错误提示要能指导用户改，而不是只说失败 */
{
  check('空输入', parseHashLink('   ').ok === false);
  const badHash = parseHashLink('ABC|6685|a.txt');
  check('短 hash 报特征码错误', badHash.ok === false && badHash.error.includes('特征码'), badHash);
  const badSize = parseHashLink(HASH + '|abc|a.txt');
  check('大小非法报大小错误', badSize.ok === false && badSize.error.includes('大小'), badSize);
  const noName = parseHashLink('pikpak-edge://import?hash=' + HASH + '&size=1');
  check('缺文件名报文件名错误', noName.ok === false && noName.error.includes('文件名'), noName);
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) {
  for (const fail of fails) console.log('  ! ' + fail);
  process.exit(1);
}
