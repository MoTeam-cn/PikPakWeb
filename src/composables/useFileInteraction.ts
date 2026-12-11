import { ref, type Ref } from 'vue';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { useFilesStore } from '@/stores/files';
import { useFeedback } from './useFeedback';
import { isFolder } from '@/utils/format';
import { pickLink } from '@/utils/links';

/**
 * 文件读/导航交互：预览、下载、进入目录、右键菜单、键盘快捷键。
 * 视图持有对话框开关状态，这里的函数只改状态与调接口。
 */
export function useFileInteraction(options: {
  previewFile: Ref<PikPakFile | null>;
  previewLoading: Ref<boolean>;
  showPreview: Ref<boolean>;
  downloadFiles: Ref<PikPakFile[]>;
  showDownload: Ref<boolean>;
}) {
  const files = useFilesStore();
  const { message } = useFeedback();

  const showContext = ref(false);
  const contextX = ref(0);
  const contextY = ref(0);
  const contextFile = ref<PikPakFile | null>(null);

  async function enterFolder(folder: PikPakFile) {
    await files.open(folder);
    files.clearSelection();
  }

  function onClickRow(file: PikPakFile, event: MouseEvent) {
    if (isFolder(file)) {
      void enterFolder(file);
      return;
    }
    if (event.ctrlKey || event.metaKey) files.toggle(file.id);
    else files.selected = [file.id];
  }

  async function openPreview(file: PikPakFile) {
    options.previewFile.value = file;
    options.showPreview.value = true;
    if (pickLink(file)) return;
    options.previewLoading.value = true;
    try {
      options.previewFile.value = await api.fileDetail(file.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '获取直链失败');
    } finally {
      options.previewLoading.value = false;
    }
  }

  /** 下载不再直接弹新窗口：把目标文件交给下载对话框，由用户挑下载源 */
  function requestDownload(targets: PikPakFile[]) {
    const list = targets.filter((item) => !isFolder(item));
    if (!list.length) {
      message.warning('文件夹不能直接下载');
      return;
    }
    options.downloadFiles.value = list;
    options.showDownload.value = true;
  }

  function downloadFile(file: PikPakFile) {
    requestDownload([file]);
  }

  async function openSelected() {
    const first = files.selectedItems[0];
    if (!first) return;
    if (isFolder(first)) await enterFolder(first);
    else await openPreview(first);
  }

  function downloadSelected() {
    const targets = files.selectedItems.filter((item) => !isFolder(item));
    if (!targets.length) {
      message.warning('请选择文件（文件夹无法直接下载）');
      return;
    }
    requestDownload(targets);
  }

  /** 打开右键菜单。参数顺序与 FileTable 的 emit 一致：(file, ctx) */
  function openContext(file: PikPakFile, ctx: MouseEvent) {
    ctx.preventDefault();
    if (!files.selected.includes(file.id)) files.selected = [file.id];
    contextFile.value = file;
    contextX.value = ctx.clientX;
    contextY.value = ctx.clientY;
    showContext.value = true;
  }



  function makeKeydownHandler(handlers: { preview: (f: PikPakFile) => void; rename: (f: PikPakFile) => void; trash: () => void; dialogsOpen: () => boolean }) {
    return (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if (handlers.dialogsOpen()) return;
      if (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowLeft')) {
        event.preventDefault();
        void files.goUp();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        void openSelected();
        return;
      }
      if (event.key === 'Delete' && files.selected.length) {
        event.preventDefault();
        handlers.trash();
        return;
      }
      if (event.key === 'F2' && files.selected.length === 1) {
        event.preventDefault();
        handlers.rename(files.selectedItems[0]);
      }
    };
  }

  return {
    showContext, contextX, contextY, contextFile,
    enterFolder, onClickRow, openPreview, downloadFile, requestDownload,
    openSelected, downloadSelected, openContext, makeKeydownHandler,
  };
}
