/**
 * Tool path policy (A-14)：tool input 路径白名单二次校验。
 *
 * @remarks
 * 这是 schema 校验之后的「第二道闸」。`Tool.inputSchema` 只能约束单个字段
 * 的类型与必填，没法表达「这个 agent 只能写 src/ 下的文件」这种跨字段、
 * 跟运行时上下文相关的策略，所以单独抽出来一层做。
 *
 * 语义：从 tool input 抽取约定好的路径字段，按「读宽、突变严」双口径逐一
 * normalize 消解 `..` 后判定：
 * - 读路径（fs `ls` 的 `path`、glob `options.cwd`、grep `options.pathPrefix`、
 *   task `fileAttachment`）走宽口径——自身命中任一前缀 ∪ 是任一前缀的祖先链
 *   （主闸 `FilteringVfsService.isVisiblePath` 同款），父链目录放行保导航链；
 * - 突变路径（write/edit 的 `path`、fs rm/rmdir/mkdir/mv/cp 的 `path`/`from`/`to`）
 *   走严格口径 {@link isMutationPathAllowed}——只认自身命中前缀。fs rm 对目录
 *   自动递归删除，祖先目录在 inner 没有「目录冲突」可兜，宽口径放行会让
 *   `rm /projects` 删穿兄弟会话与项目整树（独立复审实证，2026-12-05）。
 * 只要有一条越界就拒绝。`allowedPaths === undefined` 表示不限制（向后兼容）。
 *
 * Step 8 起智能体链路已接线（`run-agent-turn.ts` 主/子两处装配注入
 * `AgentAllowedPaths.build(...)`），主闸是 `ctx.vfs` 上的 `FilteringVfsService`
 * （越界读写报 VFS_FORBIDDEN），本模块是第二道。历史的三处缺口（`..` 不解析、
 * 漏 `options.cwd`/`options.pathPrefix`、`filePath` 幽灵字段）均已修（清单在
 * `BuiltinToolContext.allowedPaths` 字段注释里收口为已修状态）。
 *
 * @module domain/component/tool/tool-path-policy
 */

import { Path } from "@/api/common/path.js";

/** 约定：tool input 顶层这些字段出现时一律视为路径参与校验。 */
const PATH_FIELDS = ["path", "from", "to"] as const;

/**
 * 约定：这些字段是**路径数组**（逐元素展开参与校验）。
 *
 * `fileAttachment` 是 task 工具的显式交付路径列表（`string[]`）——它同样是「模型
 * 指定的文件路径」，漏抽就等于开了个只设防一次的旁路：`allowedPaths` 一旦打开，
 * 附件面就成了唯一不校验的入口。
 */
const PATH_ARRAY_FIELDS = ["fileAttachment"] as const;

/**
 * 约定：tool input 的 `options` 对象里这些字段是路径（glob 的搜索根、
 * grep 的路径前缀）——都是「模型指定的可见范围」，漏抽等于绕过主闸的
 * 结果过滤直接读越界子树。
 */
const PATH_OPTION_FIELDS = ["cwd", "pathPrefix"] as const;

export const ToolPathPolicy = {
    /**
     * 从 tool input 顶层提取所有路径字段（约定字段名见 {@link PATH_FIELDS} / {@link PATH_ARRAY_FIELDS} / {@link PATH_OPTION_FIELDS}）。
     * nm-style: keep-public — 抽取字段约定是第二道闸的攻击面清单（漏抽任一字段＝开了不设防旁路），字段集由本方法单点承载；15 处判据级单测逐字段钉死（含 fileAttachment 数组与 options.cwd/pathPrefix），内联进 check 会把攻击面清单埋进组合入口。
     */
    extractInputPaths(input: unknown): readonly string[] {
        if (typeof input !== "object" || input === null) {
            return [];
        }
        const rec = input as Record<string, unknown>;
        const paths: string[] = [];
        for (const key of PATH_FIELDS) {
            const v = rec[key];
            if (typeof v === "string" && v.length > 0) {
                paths.push(v);
            }
        }
        for (const key of PATH_ARRAY_FIELDS) {
            const v = rec[key];
            if (!Array.isArray(v)) {
                continue;
            }
            for (const item of v) {
                if (typeof item === "string" && item.length > 0) {
                    paths.push(item);
                }
            }
        }
        const options = rec.options;
        if (typeof options === "object" && options !== null) {
            const optRec = options as Record<string, unknown>;
            for (const key of PATH_OPTION_FIELDS) {
                const v = optRec[key];
                if (typeof v === "string" && v.length > 0) {
                    paths.push(v);
                }
            }
        }
        return paths;
    },

    /**
   * 读路径是否被 `allowedPaths` 放行（宽口径）。
   *
   * `allowedPaths === undefined` 表示不限制（向后兼容）。前缀比对前先
   * `Path.normalize` 消解 `..` 段（规范化失败 = 非绝对路径 / 越根，保守拒绝）。
   *
   * 口径与主闸 `FilteringVfsService.isVisiblePath` 同款：自身命中任一前缀，
   * **或是任一前缀的祖先链**——allowedPaths 五前缀的父链目录（`/projects`、
   * `/projects/{pid}`、`/projects/{pid}/sessions`）必须放行，从 `/` 逐级 list
   * 走到 `/projects/{pid}/meta` 的导航链（spec §3.3 目录行过滤细则、T-ACC1）
   * 才不会被第二道闸拦断。宽口径只服务读导航：突变路径走严格口径
   * {@link isMutationPathAllowed}——祖先目录的删除不存在 inner 目录冲突兜底
   * （fs rm 对目录自动递归）。
   *
   * nm-style: keep-public — 宽口径判据（自身命中 ∪ 祖先链放行）与 {@link isMutationPathAllowed} 构成「读宽突变严」成对口径（同款 keep-public 先例）；9 处判据级单测钉段边界伪前缀 / 祖先链双向 / 未配置放行，内联进 findDisallowedPath 会把口径埋进组合循环。
   */
    isPathAllowed(path: string, allowedPaths?: readonly string[]): boolean {
        if (allowedPaths === undefined) {
            return true;
        }
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return false;
        }
        return allowedPaths.some((prefix) => {
            const normalized = Path.normalize(prefix);
            return normalized.ok && (Path.hasPrefix(resolved.value, normalized.value) || Path.hasPrefix(normalized.value, resolved.value));
        });
    },

    /**
   * 突变路径是否被 `allowedPaths` 放行（严格口径）：normalize 后只认自身命中
   * 任一前缀，祖先链不放行。
   *
   * @remarks
   * 祖先链放行仅服务读导航；写/删/改名若同样宽口径，`rm /projects`（fs rm 对
   * 目录自动递归）会绕过「叶子互不可见」把兄弟会话与项目整树删穿——recursive
   * delete 没有目录冲突可兜，必须在第二道闸按严格口径拒（主闸
   * `FilteringVfsService` 的 requireOwn 同款口径）。
   *
   * nm-style: keep-public — 严格口径是「读宽突变严」安全不变量的具名判据
   * （2026-12-05 独立复审），与 {@link isPathAllowed} 构成策略对象的成对口径；
   * 单测按判据级逐条钉边缘语义（段边界伪前缀 / 祖先链双向拒 / 未配置放行），
   * `check` 只是组合入口——内联会把可 {@link} 引用的安全判据埋进组合方法，
   * 判据级契约测试也随之失位。
   */
    isMutationPathAllowed(path: string, allowedPaths?: readonly string[]): boolean {
        if (allowedPaths === undefined) {
            return true;
        }
        const resolved = Path.normalize(path);
        if (!resolved.ok) {
            return false;
        }
        return allowedPaths.some((prefix) => {
            const normalized = Path.normalize(prefix);
            return normalized.ok && Path.hasPrefix(resolved.value, normalized.value);
        });
    },

    /**
   * 在所有路径里找出第一条越界的；全部放行返回 `null`。
   *
   * 给 `ToolRunner.call()` 用——它只需要知道「是否要拒」以及「拒哪条路径」，
   * 不需要知道每条具体校验过程。
   *
   * nm-style: keep-public — 「拒首条越界路径」的 fail-fast 顺序契约由本方法承载（runner 的报错文案要指出拒哪条）；唯一生产调用方 check 是组合入口，3 处测试以已抽取路径直接钉定位语义。
   */
    findDisallowedPath(paths: readonly string[], allowedPaths?: readonly string[]): string | null {
        if (allowedPaths === undefined) {
            return null;
        }
        for (const p of paths) {
            if (!ToolPathPolicy.isPathAllowed(p, allowedPaths)) {
                return p;
            }
        }
        return null;
    },

    /**
   * 鸭子读 ctx 上的 `allowedPaths` 字段（不强制 ctx 必须是 BuiltinToolContext）。
   *
   * @remarks
   * `ToolRunner` 是 `Ctx = unknown` 的泛型，这里用 duck typing 把 path
   * policy 与具体上下文类型解耦：只要 ctx 长得像 `{ allowedPaths?: string[] }`
   * 就能套上策略。
   *
   * nm-style: keep-public — duck-typing 形状容错（非对象 / 缺字段 / null / 非数组逐级回落 undefined）是 ToolRunner 泛型解耦接缝的契约本体；6 处测试逐形状钉死，内联进 check 会把容错矩阵埋进组合入口。
   */
    readAllowedPaths(ctx: unknown): readonly string[] | undefined {
        if (typeof ctx !== "object" || ctx === null) {
            return undefined;
        }
        if (!("allowedPaths" in ctx)) {
            return undefined;
        }
        const v = (ctx as { allowedPaths?: unknown }).allowedPaths;
        if (v === undefined || v === null) {
            return undefined;
        }
        if (Array.isArray(v)) {
            return v as readonly string[];
        }
        return undefined;
    },

    /**
   * 一次性把策略跑完，返回首个越界路径或 `null`。
   *
   * 这是 `ToolRunner.call()` 实际调的入口——把 input 抽取与 ctx 读取封装在一起，
   * runner 那边只关心结果。顶层路径字段（path/from/to）按突变严格口径先过
   * 一遍（fs `ls` 的 `path` 是读导航，除外）；其余读路径（options.cwd /
   * options.pathPrefix / fileAttachment）按宽口径过。
   */
    check(input: unknown, ctx: unknown): string | null {
        const allowedPaths = ToolPathPolicy.readAllowedPaths(ctx);
        if (allowedPaths === undefined || typeof input !== "object" || input === null) {
            return null;
        }
        const rec = input as Record<string, unknown>;
        if (rec.action !== "ls") {
            for (const key of PATH_FIELDS) {
                const v = rec[key];
                if (typeof v === "string" && v.length > 0 && !ToolPathPolicy.isMutationPathAllowed(v, allowedPaths)) {
                    return v;
                }
            }
        }
        return ToolPathPolicy.findDisallowedPath(ToolPathPolicy.extractInputPaths(input), allowedPaths);
    },
} as const;
