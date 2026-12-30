/**
 * 会话的定位（项目 + 会话）：凡是回答「哪个项目里的哪个会话」的参数都用它，不各起名字、不写内联字面量。
 *
 * @module api/model/session/session-scope
 */

export interface SessionScope {
    readonly projectId: string;
    readonly sessionId: string;
}
