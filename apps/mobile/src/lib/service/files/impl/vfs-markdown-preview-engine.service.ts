/**
 * VFS markdown 预览引擎选择服务实现：Feature flag——plain-text RN 回退 vs WebView。
 * Default: `webview`。经 KKV `vfsMarkdownPreviewEngine`（`rn` | `webview`）覆写，
 * 不重装即可回退。端口面见 `../port/vfs-markdown-preview-engine.port.ts`。
 */
import {APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE} from '@/lib/repository/ui-pref/app-ui-keys';
import type {VfsMarkdownPreviewEngine as VfsMarkdownPreviewEngineContract, VfsMarkdownPreviewEngineService, VfsMarkdownPreviewEngineServiceDeps} from '../port/vfs-markdown-preview-engine.port';

const DEFAULT_ENGINE: VfsMarkdownPreviewEngineContract = 'webview';
const ALLOWED_ENGINES: readonly VfsMarkdownPreviewEngineContract[] = ['rn', 'webview'];

export class VfsMarkdownPreviewEngine implements VfsMarkdownPreviewEngineService {
    constructor(private readonly deps: VfsMarkdownPreviewEngineServiceDeps) {}

    default(): VfsMarkdownPreviewEngineContract {
        return DEFAULT_ENGINE;
    }

    async read(): Promise<VfsMarkdownPreviewEngineContract> {
        return this.deps.uiPref.readEnumPref(APP_UI_KEY_VFS_MARKDOWN_PREVIEW_ENGINE, ALLOWED_ENGINES, DEFAULT_ENGINE);
    }
}
