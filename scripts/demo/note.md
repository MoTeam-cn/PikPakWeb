# PikPak Edge 预览组件说明

这是一个**纯文本 / Markdown** 预览的测试文件，用来验证：

- 等宽字体与行号对齐
- 超长行的横向滚动与自动换行开关
- 大文件截断提示

```ts
const preview = (kind: FileKind) => {
  return kind === 'video' ? VideoPreview : PdfPreview;
};
```

> 文本预览只读取前 512 KB，超出部分会明确标注。