/**
 * VFS markdown 预览引擎选择服务实现：Feature flag——plain-text RN 回退 vs WebView。
 * Default: `webview`。经 KKV `vfsMarkdownPreviewEngine`（`rn` | `webview`）覆写，
 * 不重装即可回退。端口面见 `../port/vfs-markdown-preview-engine.port.ts`。
 */
import {APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE} from '@/lib/repository/app-ui-keys';
import {Repositories} from '@/lib/repository/repositories';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import type {VfsMarkdownPreviewEngine as VfsMarkdownPreviewEngineContract, VfsMarkdownPreviewEngineService} from '../port/vfs-markdown-preview-engine.port';

/** 值与类型同名单出口（原文件形态）：类型真源在 port，这里转出口给值消费者。 */
export type VfsMarkdownPreviewEngine = VfsMarkdownPreviewEngineContract;

const DEFAULT_ENGINE: VfsMarkdownPreviewEngineContract = 'webview';
const ALLOWED_ENGINES: readonly VfsMarkdownPreviewEngineContract[] = ['rn', 'webview'];

export const VfsMarkdownPreviewEngine: VfsMarkdownPreviewEngineService = {
    default: (): VfsMarkdownPreviewEngineContract => {
        return DEFAULT_ENGINE;
    },

    read: async (appUi: UiPrefStore | null | undefined): Promise<VfsMarkdownPreviewEngineContract> => {
        return Repositories.get().uiPref.readEnumPref(appUi, APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE, ALLOWED_ENGINES, DEFAULT_ENGINE);
    },
};
