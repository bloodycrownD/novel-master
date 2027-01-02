/**
 * dynamic 区宏实时展开（$time / $week_cn / $filetree）。
 *
 * @module domain/manager/prompt/expand-dynamic-macros
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { DateTime } from "@/api/common/util/datetime.js";
import { MacroRender } from "@/api/common/util/macro.js";


/** dynamic 宏展开上下文。 */
interface DynamicMacroContext {
    readonly now?: Date;
    /**
   * `{{$filetree}}` 实时渲染的会话工作区根（经内部行 workplaceManager 现取
   * 管理器渲染；服务不再绑定根）。
   */
    readonly workplaceRootPath?: string;
    /**
   * 回合快照形式的 `{{$filetree}}` 预渲染结果；
   * 传入时优先使用（不再实时调 renderFileTree），缺省回退实时渲染。
   */
    readonly filetree?: string;
}

/** 本模块的领域失败：dynamic 宏模板非法。 */
type DynamicMacroError = AppError<"PROMPT_INVALID_MACRO">;

/**
 * dynamic 区宏实时展开（原 DynamicMacrosExpansion 对象字面量补成类，登记内部行
 * dynamicMacrosExpansion）：无依赖、无内存状态，expand 方法体逐字保留
 * （ctx 是每次调用的数据上下文参数），与原单例语义一致。
 */
export class DynamicMacrosExpansion {
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get workplaceManager() { return CoreContainer.get("workplaceManager"); }
    /**
   * 展开 dynamic 文本中的白名单宏；每轮 assembly 实时计算。
   *
   * @returns 宏模板非法时返回 `PROMPT_INVALID_MACRO`，不把 infra 的 AppError 漏出本层。
   */
    async expand(content: string, ctx: DynamicMacroContext): Promise<Result<string, DynamicMacroError>> {
        const now = ctx.now ?? new Date();
        let filetree = "";
        if (content.includes("$filetree")) {
            if (ctx.filetree != null) {
                filetree = ctx.filetree;
            } else if (ctx.workplaceRootPath != null) {
                const rendered = await this.workplaceManager.renderFileTree(ctx.workplaceRootPath);
                if (!rendered.ok) {
                    // 本层契约：不把 infra 的 AppError 漏出（见 @returns），统一收口为 PROMPT_INVALID_MACRO。
                    return Result.err(new AppError("PROMPT_INVALID_MACRO", { detail: `$filetree render failed: ${rendered.error.message}`, cause: rendered.error }));
                }
                filetree = rendered.value;
            }
        }
        const root = {
            time: DateTime.localDateTime(now),
            week_cn: DateTime.weekCn(now),
            filetree,
        };
        // MacroRender.render 已 Result 化（错误通道迁移四期）：Err 在本层转译收口（见 @returns，
        // 不把 infra 的 AppError 漏出），detail/cause 与旧 catch 路径一致。
        const rendered = MacroRender.render(content, { dot: {}, root });
        if (!rendered.ok) {
            return Result.err(new AppError("PROMPT_INVALID_MACRO", { descriptor: { key: "error.prompt.macro_expand_failed", params: { detail: rendered.error.message } }, cause: rendered.error }));
        }
        return Result.ok(rendered.value);
    }
}
