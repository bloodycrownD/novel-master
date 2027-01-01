/**
 * 将用户原文 + 附件 action XML wrap 为 LLM 可见 XML（不写回 content_json）。
 *
 * 增量统一为单一 `<user-ops>`；action 顺序：文件 / 目录 / 技能引用 → 批注。
 * 送模型时 body 每行非空前缀 4 空格。
 * 运行时可选注入 `<extra-info>` 纯文本块（customAttach），位置在 `</user-ops>` 之后、`</attachment>` 之前。
 *
 * @module domain/component/chat/prompt/user-message-formatter
 */

export const UserMessageFormatter = {

    /** 送 LLM 时对 body 每行非空前缀 4 空格。 */
    indentUserOpsBody(body: string): string {
        return body.split("\n").map((line) => (line.length === 0 ? line : `    ${line}`)).join("\n");
    },

    /**
     * 没有 action 也没有 extra-info → 恒等原文；否则 `<attachment>…</attachment><user-input>…</user-input>`。
     *
     * 全部非空 action XML 按给定顺序拼进单一 `<user-ops>`。
     * 只有 `extraInfo` 时仍包外层 `<attachment>` 承载 `<extra-info>`，此时不含 `<user-ops>`；
     * 上游解析器按「外层 `<attachment>` 是否存在」判定，不假定 `<user-ops>` 必然出现。
     */
    /** nm-style: keep-public — LLM wrap 唯一入口；测试直接锁 XML 形态。 */
    wrapForLlm(plainText: string, actions: readonly string[] | undefined | null, extraInfo?: string): string {
        const body = (actions ?? []).map((action) => action.trim()).filter((action) => action.length > 0).join("\n\n");
        const trimmedExtraInfo = typeof extraInfo === "string" ? extraInfo.trim() : "";
        const lines: string[] = ["<attachment>"];
        if (body !== "" || trimmedExtraInfo !== "") {
            if (body !== "") {
                lines.push(`  <user-ops>`, UserMessageFormatter.indentUserOpsBody(body), `  </user-ops>`);
            }
            if (trimmedExtraInfo !== "") {
                lines.push(`  <extra-info>`, UserMessageFormatter.indentUserOpsBody(trimmedExtraInfo), `  </extra-info>`);
            }
            lines.push("</attachment>", "<user-input>", plainText, "</user-input>");
            return lines.join("\n");
        }
        return plainText;
    },
} as const;
