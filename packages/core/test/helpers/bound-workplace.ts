import type { WorkplaceManager } from "@/internal/domain/manager/workplace/workplace.manager.js";
import type { WorkplacePort } from "@/internal/domain/manager/workplace/workplace.manager.js";

/**
 * 按根绑定的工作区服务适配器（对象装配「不做按参数现造的行」定稿的测试改道）：
 * workplaceAt 函数行退役后，rootPath 是 WorkplacePort 每个用到它的方法的首个
 * 参数；本适配器把根在构造时绑死，测试调用点保持「服务绑定根」的旧读法——转调
 * 全部落到传入的真实行实例 / 管理器，不伪造任何行为，断言与期望值逐字不变。
 */
export function boundWorkplace(wt: WorkplaceManager, rootPath: string): WorkplacePort {
    return {
        setDirRule: (input) => wt.setDirRule(rootPath, input),
        getDirRule: (dirPath) => wt.getDirRule(dirPath),
        listDirRules: () => wt.listDirRules(rootPath),
        setFileRule: (input) => wt.setFileRule(input),
        deleteRules: (pathPrefix) => wt.deleteRules(pathPrefix),
        renameRules: (oldPrefix, newPrefix) => wt.renameRules(oldPrefix, newPrefix),
        materializeLiveView: () => wt.materializeLiveView(rootPath),
        materializePersistBlock: () => wt.materializePersistBlock(rootPath),
        evaluateRuleView: () => wt.evaluateRuleView(rootPath),
        buildListRows: () => wt.buildListRows(rootPath),
        listDir: (dir) => wt.listDir(rootPath, dir),
        relativePath: (path) => wt.relativePath(rootPath, path),
        renderFileTree: () => wt.renderFileTree(rootPath),
    };
}
