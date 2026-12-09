/**
 * 转录引擎退役开关读口的手机端端口：读一次引擎键、丢弃读到的值，恒返回
 * `webview`（引擎开关已于 2026-10-01 退役，历史口径与「为什么保留读动作」
 * 见 impl 文件头）。实现住 `../impl/chat-transcript-engine.service.ts`。
 */
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';

/** createChatTranscriptEngine 的声明式依赖（成员名 = 登记表条目名，spec §2.2）。 */
export interface ChatTranscriptEngineDeps {
    readonly uiPref: UiPrefStore;
}

/**
 * 引擎取值。`'legacy-rn'` 只为**兼容既有 KKV 存量**而保留在联合类型里——
 * 它已不再是可选分支，代码里不应再出现按它分支的判断。
 */
export type ChatTranscriptEngineValue = 'legacy-rn' | 'webview';

export interface ChatTranscriptEngine {
    /** 恒为 `webview`（引擎开关已退役，见 impl 文件头）。 */
    default(): ChatTranscriptEngineValue;

    /**
   * 读一次引擎键、**丢弃读到的值**，恒返回 `webview`。
   * 保留读动作是刻意的：让这个键有个显式消费点；返回值不带任何分支语义。
   */
    read(): Promise<ChatTranscriptEngineValue>;
}
