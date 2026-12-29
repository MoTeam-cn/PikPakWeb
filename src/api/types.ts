export interface UserProfile {
  sub?: string;
  name?: string;
  email?: string;
  picture?: string;
  avatar?: string;
  level?: string;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  /** 过期时间戳（毫秒） */
  expires_at: number;
  /** 与令牌绑定的设备 ID，登录、刷新、后续调用必须一致 */
  device_id?: string;
  user: UserProfile | null;
}

/** file.detail 中 links 映射里的链接对象（旧数据可能是字符串） */
export interface PikPakLinkInfo {
  url?: string;
  token?: string;
  expire?: string;
}

export interface PikPakMediaVideo {
  width?: number;
  height?: number;
  duration?: number;
  bit_rate?: number;
  frame_rate?: number;
  video_codec?: string;
  audio_codec?: string;
  video_type?: string;
  hdr_type?: string;
}

/** file.detail 的 medias[]：同一视频的多个画质/编码器版本，link 为对象（旧数据可能是字符串） */
export interface PikPakMedia {
  media_id?: string;
  media_name?: string;
  category?: string;
  is_default?: boolean;
  is_origin?: boolean;
  is_visible?: boolean;
  priority?: number;
  need_more_quota?: boolean;
  resolution_name?: string;
  link?: string | PikPakLinkInfo | null;
  video?: PikPakMediaVideo;
}

export interface PikPakFile {
  id: string;
  name: string;
  kind: string;
  size?: string;
  hash?: string;
  mime_type?: string;
  phase?: string;
  parent_id?: string;
  file_extension?: string;
  folder_type?: string;
  trashed?: boolean;
  created_time?: string;
  modified_time?: string;
  progress?: number;
  web_content_link?: string;
  thumbnail?: { url?: string; size?: string } | null;
  medias?: PikPakMedia[];
  links?: Record<string, PikPakLinkInfo> | null;
  starred?: boolean;
}

export interface FileListResult {
  kind?: string;
  files: PikPakFile[];
  next_page_token: string;
  is_recycle_bin: boolean;
}

export interface OfflineTask {
  id: string;
  name: string;
  kind?: string;
  phase: string;
  progress?: number;
  message?: string;
  file_id?: string;
  file_size?: string;
  created_time?: string;
  modified_time?: string;
}

export interface OfflineListResult {
  tasks: OfflineTask[];
  next_page_token: string;
}

export interface QuotaResult {
  limit: string;
  usage: string;
  usage_in_trash?: string;
  free: number;
}

export interface VipResult {
  status: string;
  expire: string;
  result?: string | null;
}

export interface LoginResult {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  sub?: string;
  device_id?: string;
  /** 非空表示上游要求人工过人机校验 */
  captcha_url?: string;
  user: UserProfile;
}

export interface DiagnoseResult {
  client_id: string;
  auth_mode: string;
  captcha_token: boolean;
  human_captcha_required: boolean;
  country_code: string | null;
  captcha_event: string | null;
  note: string;
}

export interface VerificationSendResult {
  verification_id: string;
  expires_in?: number;
}

export interface BatchOperation {
  operation: 'trash' | 'untrash' | 'copy' | 'move' | 'delete';
  ids: string[];
  to_parent_id?: string;
}
