/**
 * VFS markdown 预览引擎选择服务端口：Feature flag——plain-text RN 回退 vs WebView。
 * Default: `webview`。经 KKV `vfsMarkdownPreviewEngine`（`rn` | `webview`）覆写，
 * 不重装即可回退。实现住 `impl/vfs-markdown-preview-engine.service.ts`。
 */
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';

export type VfsMarkdownPreviewEngine = 'rn' | 'webview';

export interface VfsMarkdownPreviewEngineService {
    /** 默认引擎（无配置回退）。 */
    default(): VfsMarkdownPreviewEngine;
    /** 读当前引擎偏好（未配置 / 非法值回退默认）。 */
    read(appUi: UiPrefStore | null | undefined): Promise<VfsMarkdownPreviewEngine>;
}
