/**
 * 文件动作：列表 / 详情 / 建夹 / 重命名 / 批量 / 回收站 / 秒传。
 * 端点移植自 PikPakWeb 的 List.php / DownLoad.php / CreateFolder.php / Rename.php / FileOperations.php / AddFileSignature.php。
 */
import { PikPakError, STATUS } from './pikpak-client.js';
import { drive } from './channels.js';
import { requireParam, requireToken } from './actions-auth.js';

/** 列表过滤条件：与 PikPakWeb 一致（完成后 + 按回收站状态区分） */
const FILE_FILTERS = {
  complete: { phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: false } },
  trashed: { phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: true } },
};

/** 秒传失败时的兜底消息（上游 error_description 缺失时用） */
const ERROR_FALLBACK = '无法导入该文件';

export const FILE_ACTIONS = {  /* ---------- 文件 ---------- */

  /** 文件列表（对应 List.php / List_RecycleBin.php） */
  'file.list': async (cfg, params, ctx) => {
    const trashed = Boolean(params.trashed);
    const filters = params.filters || (trashed ? FILE_FILTERS.trashed : FILE_FILTERS.complete);
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      token: requireToken(ctx),
      query: {
        filters: typeof filters === 'string' ? filters : JSON.stringify(filters),
        parent_id: params.parent_id === undefined ? '' : params.parent_id,
        page_token: params.page_token || '',
        page_size: params.page_size || 100,
        with_audit: params.with_audit ? 'true' : undefined,
        // 实测：上游 order 只接受整型枚举，传 file_name 之类的字符串会被 400 拒绝
        // （parsing field "order": ... is not a valid value），因此默认不传，排序交给前端。
        order: params.order !== undefined && /^\d+$/.test(String(params.order)) ? String(params.order) : undefined,
      },
    });
    if (!data.files && data.kind !== 'drive#fileList') {
      throw new PikPakError('E_LIST_FAILED', { status: STATUS.LIST_FAILED, httpStatus: 502 });
    }
    return { kind: data.kind, files: data.files || [], next_page_token: data.next_page_token || '', is_recycle_bin: Boolean(trashed) };
  },

  /** 文件详情（含直链，对应 DownLoad.php） */
  'file.detail': async (cfg, params, ctx) => {
    const id = requireParam(params, 'id');
    const data = await drive(cfg, { path: '/drive/v1/files/' + encodeURIComponent(id), token: requireToken(ctx) });
    return {
      id: data.id,
      name: data.name,
      size: data.size,
      hash: data.hash,
      kind: data.kind,
      mime_type: data.mime_type,
      phase: data.phase,
      web_content_link: data.web_content_link || '',
      medias: data.medias || [],
      links: data.links || null,
      thumbnail: data.thumbnail || null,
      created_time: data.created_time,
      modified_time: data.modified_time,
      parent_id: data.parent_id,
    };
  },

  /** 新建文件夹（对应 CreateFolder.php） */
  'file.folder.create': async (cfg, params, ctx) => {
    const name = requireParam(params, 'name');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: { kind: 'drive#folder', parent_id: params.parent_id || '', name },
    });
    if (!data.file || !data.file.id) {
      throw new PikPakError('E_CREATE_FOLDER_FAILED', { status: STATUS.CREATE_FOLDER_FAILED, httpStatus: 502 });
    }
    return { id: data.file.id, name: data.file.name };
  },

  /** 重命名（对应 Rename.php） */
  'file.rename': async (cfg, params, ctx) => {
    const id = requireParam(params, 'id');
    const name = requireParam(params, 'name');
    const data = await drive(cfg, {
      path: '/drive/v1/files/' + encodeURIComponent(id),
      method: 'PATCH',
      token: requireToken(ctx),
      body: { name },
    });
    if (data.name !== name) {
      throw new PikPakError('E_RENAME_FAILED', { status: STATUS.RENAME_FAILED, httpStatus: 502 });
    }
    return { id, name };
  },

  /** 批量操作（对应 FileOperations.php）：trash / untrash / copy / move / delete */
  'file.batch': async (cfg, params, ctx) => {
    const operation = requireParam(params, 'operation');
    const ids = requireParam(params, 'ids');
    const map = {
      trash: 'files:batchTrash',
      untrash: 'files:batchUntrash',
      copy: 'files:batchCopy',
      move: 'files:batchMove',
      delete: 'files:batchDelete',
    };
    const endpoint = map[operation];
    if (!endpoint) {
      throw new PikPakError('E_UNKNOWN_ACTION', { httpStatus: 400, detail: operation });
    }
    const body = { ids: Array.isArray(ids) ? ids : [ids] };
    // 实测：字段是 to，且必须是对象 { parent_id }（字符串会 proto syntax error，
    // 写成 to_parent_id 会 400 invalid BatchCopyFilesRequest.To: value is required）
    if (operation === 'copy' || operation === 'move') {
      const target = params.to_parent_id || params.to || '';
      body.to = { parent_id: typeof target === 'string' ? target : (target && target.parent_id) || '' };
    }
    const data = await drive(cfg, {
      path: '/drive/v1/' + endpoint,
      method: 'POST',
      token: requireToken(ctx),
      body,
    });
    if (!data.task_id) {
      throw new PikPakError('E_OPERATION_FAILED', { status: STATUS.OPERATION_FAILED, httpStatus: 502 });
    }
    return { task_id: data.task_id };
  },

  /**
   * 清空回收站：实测唯一端点是 DELETE /drive/v1/files/trash:empty
   * （POST 会 501）。回收站本来就是空的时候，上游会回 file_not_found(5)，
   * 这种情况按成功处理，否则用户清空第二次会被报错劝住。
   */
  'file.emptyTrash': async (cfg, params, ctx) => {
    const token = requireToken(ctx);
    try {
      await drive(cfg, { path: '/drive/v1/files/trash:empty', method: 'DELETE', token });
    } catch (err) {
      const notFound = err instanceof PikPakError && (err.upstream?.error === 'file_not_found' || err.upstream?.error_code === 5);
      if (!notFound) throw err;
    }
    return { emptied: true };
  },

  /** 按 hash 秒传导入（对应 AddFileSignature.php） */
  'file.importByHash': async (cfg, params, ctx) => {
    const name = requireParam(params, 'name');
    const size = requireParam(params, 'size');
    const hash = requireParam(params, 'hash');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: {
        kind: 'drive#file',
        parent_id: params.parent_id || '',
        // 对照 rclone 的 RequestNewFile：folder_type 是 always required。只传
        // parent_id 时上游会把秒传文件落到默认的「My Upload」，而不是当前目录；
        // 显式给 NORMAL 才会按 parent_id 落点。
        folder_type: 'NORMAL',
        name,
        size: String(size),
        hash,
        upload_type: 'UPLOAD_TYPE_RESUMABLE',
        objProvider: { provider: 'UPLOAD_TYPE_UNKNOWN' },
      },
    });
    if (data.upload_type !== 'UPLOAD_TYPE_UNKNOWN') {
      const message = data.upload_type === 'UPLOAD_TYPE_RESUMABLE'
        ? '服务器没有找到该文件（hash 不匹配，无法秒传）'
        : (data.error_description || ERROR_FALLBACK);
      throw new PikPakError('E_FILE_NOT_FOUND', { status: STATUS.OFFLINE_FAILED, httpStatus: 404, message });
    }
    return { imported: true, file: data.file || null };
  },

};
