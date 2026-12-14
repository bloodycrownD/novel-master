/**
 * 历史遗留的转录引擎开关（`legacy-rn` / `webview`）——**已于 2026-10-01 退役**。
 *
 * ## 为什么退役
 *
 * chat-webview-unify 迭代把「转录面 + 输入面」合并进单个
 * `ChatConversationWebView` 宿主（合成包 `chat-conversation`），`legacy-rn`
 * 那条老链路随之失去存在意义：`MessageList.tsx` / `ChatComposer.tsx` /
 * `ComposerAtPathInput.tsx` / `MessageActionMenu.tsx` 四个组件、滚动缓存的
 * legacy 回落读取、`legacy_cache_discarded` 遥测分支全部删除。用户 2026-10-01
 * 拍板 Q1：**开关随本迭代退役，不留线上回滚面**——要回滚走 git revert /
 * 重新发版，不再靠一个用户几乎不会去改的 KKV 键。
 *
 * ## 现在的语义：键照读，值一律忽略
 *
 * 即便 KKV 里还留着历史版本写入的 `legacy-rn`（这个键不会被清掉——它是用户
 * 偏好存储，不随代码迭代回收），也一律按 `webview` 走。**保留读取是刻意的**：
 * 一是这个键因此仍有一个显式的消费点，「谁在读、为什么忽略」写在这里，
 * 免得后人看到「读了个值却不用」误判成漏改、把 legacy 分支复活；二是
 * 键留在 KKV 里不会因为无人认领而显得可疑。
 *
 * 本文件**不删**：它是这段历史的口径出处，也是将来真要清理该键时的锚点。
 * 消费方仅剩 `ChatTabProvider`（读一次、值丢弃）。
 * 端口与随迁类型见 `../port/chat-transcript-engine.port.ts`。
 */
import {Container} from '@/lib/container';
import {APP_UI_KEY_CHAT_TRANSCRIPT_ENGINE} from '@/lib/repository/ui-pref/app-ui-keys';
import type {ChatTranscriptEngine as ChatTranscriptEnginePort, ChatTranscriptEngineValue} from '../port/chat-transcript-engine.port';

const DEFAULT_ENGINE: ChatTranscriptEngineValue = 'webview';
const ALLOWED_ENGINES: readonly ChatTranscriptEngineValue[] = ['legacy-rn', 'webview'];

// nm-style: keep-public — 登记行 chatTranscriptEngine 的服务类（registry.ts 唯一消费，spec §3.2）
export class ChatTranscriptEngine implements ChatTranscriptEnginePort {
    // UI 偏好 store（登记行 uiPrefRepository）：取值属性，read 调用时才查登记表（每代新 store）。
    private get uiPref() {
        return Container.get('uiPrefRepository');
    }

    /** 恒为 `webview`（引擎开关已退役，见文件头）。 */
    readonly default: ChatTranscriptEnginePort['default'] = () => {
        return DEFAULT_ENGINE;
    };

    /**
     * 读一次引擎键、**丢弃读到的值**，恒返回 `webview`。
     *
     * 保留读动作是为了让这个键有个显式消费点（理由见文件头），返回值不带任何
     * 分支语义——调用方拿到的永远是 `DEFAULT_ENGINE`。
     */
    readonly read: ChatTranscriptEnginePort['read'] = async (): Promise<ChatTranscriptEngineValue> => {
        await this.uiPref.readEnumPref(APP_UI_KEY_CHAT_TRANSCRIPT_ENGINE, ALLOWED_ENGINES, DEFAULT_ENGINE);
        return DEFAULT_ENGINE;
    };
}
