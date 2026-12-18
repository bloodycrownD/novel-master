import type { WorkplaceManager } from "../../src/internal/domain/manager/workplace/workplace.manager.js";

/**
 * 按根绑定的工作区管理器适配器：WorkplaceManager 每个方法的首个参数都是 rootPath，
 * 本适配器把根在构造时绑死，测试调用点保持「绑定根」的旧读法——转调全部落到传入的
 * 真实管理器实例，不伪造任何行为，断言与期望值逐字不变。
 *
 * 只收口管理器身上仍然存在的四个方法。目录 / 文件规则的增删改查、目录列表行、
 * 相对路径、规则快照刷新已不在 WorkplaceManager 上：读规则走 vfsManager.ls 的
 * 条目元信息 rule，改规则走 vfsMetaManager.update(path, { rule })，列表行 / 相对路径 /
 * 标签等纯计算走 @novel-master/core/common 的 workplace 纯函数。
 */
export function boundWorkplace(wt: WorkplaceManager, rootPath: string): Pick<WorkplaceManager, "materializeLiveView" | "materializePersistBlock" | "evaluateRuleView" | "renderFileTree"> {
    return {
        materializeLiveView: () => wt.materializeLiveView(rootPath),
        materializePersistBlock: () => wt.materializePersistBlock(rootPath),
        evaluateRuleView: () => wt.evaluateRuleView(rootPath),
        renderFileTree: () => wt.renderFileTree(rootPath),
    };
}
