import { ref } from 'vue';
import { useDialog, useMessage } from 'naive-ui';
import { api } from '@/api/client';
import { useFilesStore } from '@/stores/files';
import { useFeedback } from './useFeedback';

/**
 * 文件写操作集合（对话框 submit 的统一出口）：
 * 建夹 / 重命名 / 离线 / 秒传 / 复制移动 —— 视图只负责开关对话框与传参。
 */
export function useFileActions() {
  const files = useFilesStore();
  const { message, dialog } = useFeedback();
  const busy = ref(false);

  async function submitCreate(name: string) {
    busy.value = true;
    try {
      await files.createFolder(name);
      message.success('文件夹已创建');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      busy.value = false;
    }
  }

  async function submitRename(id: string, name: string) {
    busy.value = true;
    try {
      await files.rename(id, name);
      message.success('已重命名');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重命名失败');
    } finally {
      busy.value = false;
    }
  }

  async function submitOffline(urls: string[]) {
    busy.value = true;
    let done = 0;
    try {
      for (const url of urls) {
        try {
          await api.offlineAdd(url, files.parentId);
          done += 1;
        } catch (err) {
          message.error((err instanceof Error ? err.message : '添加失败') + '：' + url.slice(0, 40));
        }
      }
      if (done) message.success('已添加 ' + done + ' 个离线任务');
      return done > 0;
    } finally {
      busy.value = false;
    }
  }

  async function submitHash(payload: { name: string; size: string; hash: string }) {
    busy.value = true;
    try {
      await api.importByHash({ ...payload, parent_id: files.parentId });
      message.success('秒传成功');
      await files.refresh();
      return true;
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入失败');
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function onPick(mode: 'copy' | 'move', targetId: string, targetName: string) {
    busy.value = true;
    try {
      const ids = files.selected.slice();
      if (mode === 'copy') await files.copyTo(ids, targetId);
      else await files.moveTo(ids, targetId);
      message.success('已' + (mode === 'copy' ? '复制' : '移动') + '到「' + targetName + '」');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      busy.value = false;
    }
  }

  function confirmTrash(targets: { id: string; name: string }[]) {
    if (!targets.length) return;
    const preview = targets.slice(0, 2).map((item) => item.name).join('、');
    dialog.warning({
      title: '移入回收站',
      content: '将 ' + targets.length + ' 个项目移入回收站？' + (targets.length <= 2 && preview ? '（' + preview + '）' : ''),
      positiveText: '移入回收站',
      negativeText: '取消',
      onPositiveClick: async () => {
        busy.value = true;
        try {
          await files.trash(targets.map((item) => item.id));
          message.success('已移入回收站');
        } catch (err) {
          message.error(err instanceof Error ? err.message : '操作失败');
        } finally {
          busy.value = false;
        }
      },
    });
  }

  return { busy, submitCreate, submitRename, submitOffline, submitHash, onPick, confirmTrash };
}
