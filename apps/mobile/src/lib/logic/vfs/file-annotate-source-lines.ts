/**
 * 批注的源文件行窗口：拿划词原文在源文本里反查，给模型读附件时多一个「第 N 行」的位置提示。
 * 先按原文找，找不到再把两边的换行统一成 LF 找一次；都找不到返回 null，调用方不填行号。
 */
export const FileAnnotateSourceLines = {
    // nm-style: keep-public — 纯数据加工按 nm-rn-style §6 住 lib/logic/<功能>，组件目录不放 .ts，不内联进组件。
    locate(content: string, originalText: string): {startLine: number; endLine: number} | null {
        const needle = originalText.replace(/\u00a0/g, ' ');
        if (needle.length === 0 || content.length === 0) {
            return null;
        }
        const normalize = (text: string): string => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        const direct = content.indexOf(needle);
        const haystack = direct >= 0 ? content : normalize(content);
        const at = direct >= 0 ? direct : haystack.indexOf(normalize(needle));
        if (at < 0) {
            return null;
        }
        const matchLen = direct >= 0 ? needle.length : normalize(needle).length;
        return {startLine: lineAt(haystack, at), endLine: lineAt(haystack, at + matchLen - 1)};
    },
};

/** 0-based 字符偏移 → 1-based 行号；CRLF 当一个换行。 */
function lineAt(text: string, offset: number): number {
    let line = 1;
    for (let i = 0; i < offset; i++) {
        const ch = text[i]!;
        if (ch === '\r') {
            if (text[i + 1] === '\n') {
                i++;
            }
            line++;
        } else if (ch === '\n') {
            line++;
        }
    }
    return line;
}
