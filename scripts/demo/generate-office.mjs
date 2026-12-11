import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import JSZip from 'jszip';

/** 生成预览用的最小 docx / xlsx / zip 样例，内容固定，方便离线验收 */
const here = dirname(fileURLToPath(import.meta.url));

function docxDocument() {
  const para = (text, bold = false, size = 22) =>
    '<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr>' +
    (bold ? '<w:b/>' : '') +
    '<w:sz w:val="' + size + '"/></w:rPr><w:t xml:space="preserve">' + text + '</w:t></w:r></w:p>';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:body>' +
    para('PikPak Edge 预览组件验收', true, 36) +
    para('这是一份用于验证 docx 预览的样例文档，由 docx-preview 渲染。') +
    para('第一章 背景', true, 26) +
    para('文件列表页需要覆盖常见文档格式，避免用户为了看一眼内容先下载几十兆。') +
    para('第二章 方案', true, 26) +
    para('docx 走 docx-preview 渲染分页，xlsx 走 SheetJS 转表格，zip 只读中央目录列出文件清单。') +
    para('第三章 结论', true, 26) +
    para('预览能力本身是只读的，不改变原有下载与代理链路。') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
    '</w:body></w:document>'
  );
}

async function makeDocx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
  zip.file('word/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`);
  zip.file('word/document.xml', docxDocument());
  await writeFile(join(here, 'plan.docx'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

function xlsxSheet(rows) {
  const col = (i) => String.fromCharCode(65 + i);
  const cells = rows
    .map((row, r) => {
      const cs = row
        .map((value, c) => {
          const ref = col(c) + (r + 1);
          const style = r === 0 ? ' s="1"' : '';
          if (r > 0 && /^-?\d+(\.\d+)?$/.test(value)) {
            return '<c r="' + ref + '"><v>' + value + '</v></c>';
          }
          return '<c r="' + ref + '" t="inlineStr"' + style + '><is><t>' + value + '</t></is></c>';
        })
        .join('');
      return '<row r="' + (r + 1) + '">' + cs + '</row>';
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<cols><col min="1" max="1" width="26" customWidth="1"/><col min="2" max="4" width="14" customWidth="1"/></cols>' +
    '<sheetData>' + cells + '</sheetData></worksheet>'
  );
}

async function makeXlsx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="季度预算" sheetId="1" r:id="rId1"/><sheet name="人员编制" sheetId="2" r:id="rId2"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml', xlsxSheet([
    ['部门', 'Q1', 'Q2', 'Q3'],
    ['产品', '120000', '145000', '168000'],
    ['研发', '260000', '280000', '310000'],
    ['设计', '88000', '92000', '101000'],
    ['运营', '76000', '83000', '90000'],
    ['合计', '544000', '600000', '669000'],
  ]));
  zip.file('xl/worksheets/sheet2.xml', xlsxSheet([
    ['岗位', '在岗', '计划'],
    ['前端', '6', '8'],
    ['后端', '5', '7'],
    ['测试', '2', '3'],
  ]));
  await writeFile(join(here, 'budget.xlsx'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

async function makeZip() {
  const zip = new JSZip();
  const folder = zip.folder('稿子');
  folder.file('README.md', '# 素材包\n\n这里放的是可预览的示例文件。');
  folder.file('分镜.txt', '镜头 1：片头\n镜头 2：目录\n镜头 3：结尾');
  zip.file('封面.png', await (await import('node:fs/promises')).readFile(join(here, 'design.png')));
  zip.file('说明.pdf', await (await import('node:fs/promises')).readFile(join(here, 'spec.pdf')));
  await writeFile(join(here, 'archive.zip'), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
}

await makeDocx();
await makeXlsx();
await makeZip();
console.log('generated plan.docx / budget.xlsx / archive.zip');
