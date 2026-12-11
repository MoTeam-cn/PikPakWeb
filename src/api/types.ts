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
  medias?: Array<{ link: string; category?: string; is_default?: boolean }>;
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
