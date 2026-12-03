/**
 * Feature flag: plain-text RN rollback vs WebView for VFS markdown preview body.
 *
 * Default: `webview`. Override via KKV `vfsMarkdownPreviewEngine` (`rn` | `webview`)
 * for rollback without reinstalling.
 */
import {APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE} from '@/lib/repository/app-ui-keys';
import {Repositories} from '@/lib/repository/repositories';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';

export type VfsMarkdownPreviewEngine = 'rn' | 'webview';

const DEFAULT_ENGINE: VfsMarkdownPreviewEngine = 'webview';
const ALLOWED_ENGINES: readonly VfsMarkdownPreviewEngine[] = ['rn', 'webview'];

export const VfsMarkdownPreviewEngine = {
    default: (): VfsMarkdownPreviewEngine => {
        return DEFAULT_ENGINE;
    },

    read: async (appUi: UiPrefStore | null | undefined): Promise<VfsMarkdownPreviewEngine> => {
        return Repositories.get().uiPref.readEnumPref(appUi, APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE, ALLOWED_ENGINES, DEFAULT_ENGINE);
    },
} as const;
