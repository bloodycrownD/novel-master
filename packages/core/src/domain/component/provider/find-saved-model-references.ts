/**
 * Saved model 引用扫描的纯解析段：安全解析一行 JSON（存量脏数据降级 null）。
 *
 * 扫描编排段（KKV / 项目表 / 会话表 / agent 定义文件）在
 * `domain/manager/provider/find-saved-model-references`。
 *
 * @module domain/component/provider/find-saved-model-references
 */

export const SavedModelParse = {
    /**
   * 安全解析一行 JSON；解析失败（存量脏数据）返回 null。
   *
   * ⚠️ 守卫因一条脏数据整体抛错 = 守卫失效（比不扫更糟），所以每个扫描段都必须包住。
   */
    safeParseRecord(raw: string | null): Record<string, unknown> | null {
        if (raw == null) {
            return null;
        }
        try {
            const parsed = JSON.parse(String(raw)) as unknown;
            if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
                return null;
            }
            return parsed as Record<string, unknown>;
        } catch {
            return null;
        }
    },
} as const;
