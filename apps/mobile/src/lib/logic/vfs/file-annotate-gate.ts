/**
 * Mobile 划词批注入口门闩（P1-D2）：仅预览态 + 会话工作区文件。
 *
 * 统一路径模型下不再有 scope 枚举：会话身份由 FileEditorScreen 以路由参数
 * （或路径前缀反解）得出后传入，这里只判「有会话身份」。
 */

export namespace FileAnnotateGate {
    /**
   * 是否挂载划词批注入口。
   * - 仅 `previewMode === true`
   * - 仅带会话身份（sessionId 非空）
   * - 全部文件页 / 技能子树等非会话文件 / 编辑态 → false
   */
    export function shouldEnable(input: {
        readonly previewMode: boolean;
        readonly sessionId?: string;
    }): boolean {
        return (
            input.previewMode === true &&
            typeof input.sessionId === 'string' &&
            input.sessionId.length > 0
        );
    }
}
