import { useDialog, useMessage, useNotification } from 'naive-ui';

/**
 * 反馈的统一出口：视图一律通过这里发消息/通知/确认框，
 * 便于全局调整行为（例如统一把 message 的时长、位置集中管理），不散落在视图里。
 */
export function useFeedback() {
  const message = useMessage();
  const notification = useNotification();
  const dialog = useDialog();

  return {
    message,
    notification,
    dialog,
    /** 成功提示 */
    ok: (text: string) => message.success(text),
    /** 失败提示 */
    fail: (err: unknown, fallback = '操作失败') => {
      const text = err instanceof Error ? err.message : fallback;
      message.error(text);
    },
    /** 危险确认（移入回收站 / 彻底删除 / 清空回收站共用） */
    confirmDanger: (options: { title: string; content: string; positive: string; onConfirm: () => Promise<void> | void }) =>
      dialog.warning({
        title: options.title,
        content: options.content,
        positiveText: options.positive,
        negativeText: '取消',
        onPositiveClick: async () => {
          try {
            await options.onConfirm();
          } catch (err) {
            message.error(err instanceof Error ? err.message : '操作失败');
          }
        },
      }),
    /** 完成一项长任务时用通知，不打断用户 */
    doneNotice: (title: string, content: string) =>
      notification.create({ title, content, type: 'success', duration: 4000 }),
  };
}
