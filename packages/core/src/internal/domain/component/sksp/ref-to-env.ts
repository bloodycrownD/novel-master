/**
 * Maps SKSP refs to environment variable names.
 *
 * @module domain/component/sksp/ref-to-env
 */

/**
 * SKSP ref → 环境变量名映射。
 */
export const SkspRefToEnv = {
    /**
   * `provider/<id>/apiKey` →`NOVEL_MASTER_PROVIDER_<ID>_API_KEY`.
   * Returns `null` when ref is not a provider apiKey ref.
   *
   * nm-style: keep-public — ref → 环境变量名的命名契约（`NOVEL_MASTER_PROVIDER_<ID>_API_KEY`、非 [A-Z0-9] 折叠为下划线）是 SKSP 与宿主环境共享的约定，名字漂移即密钥读取失败；唯一生产调用方 sksp-factory.manager 只消费名字，测试经本方法钉命名契约。
   */
    toEnvVar(ref: string): string | null {
        const m = /^provider\/([^/]+)\/apiKey$/.exec(ref);
        if (!m) {
            return null;
        }
        const id = m[1]!.toUpperCase().replace(/[^A-Z0-9]/g, "_");
        return `NOVEL_MASTER_PROVIDER_${id}_API_KEY`;
    },
} as const;
