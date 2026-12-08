/**
 * OpenAI chat 风格消息（role / content 必填，name 可选）。
 *
 * nm-style: keep-public — countTokens 公开签名
 */
export interface ChatTokenMessage {
    readonly role: string;
    readonly content: string;
    readonly name?: string;
}
