/**
 * 文件列表的装配流程实现：有 workplace 的工作区子树一次 `VfsService.tree` 拿全根
 * 条目元信息，智能排序规则编译后 `WorkplaceEval.evaluate` 出该根的规则视图（按根
 * 一份），列表行由 `WorkplaceEval.listDir` 从视图推导；重拉本身就是文件变动后的
 * 刷新信号，所以每次重拉都重新 tree + evaluate，不跨调用缓存视图。无 workplace 的
 * 宿主（全部文件页、技能详情页 meta 子树）走 `VfsService.ls` + 客户端 orphan 排序。
 * 展示映射留 lib/logic/vfs。端口面见 `../port/vfs-list.port.ts`。
 */
import {Result, WorkplaceEval} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {VfsRowMapper} from '@/lib/logic/vfs/vfs-row-mapper';
import type {MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import {VfsDirectChildrenOrder} from '@/lib/logic/vfs/vfs-direct-children-order';
import type {ReloadRowsParams, VfsListService} from '@/lib/service/vfs';

export class VfsListManager implements VfsListService {
    private get vfsService() { return Container.get('vfsService'); }
    private get coreSmartSortRule() { return Container.get('coreSmartSortRule'); }

    /**
     * reload 数据流：有 workplace 走一次按根评估（tree 全根条目 → 编译智能排序规则 →
     * evaluate 出该根的规则视图，一次一份；顺序即 core 排序结果，徽标/副标题/纳入元
     * 数据随行携带）；无 workplace 走 ls（元数据权威源）+ orphan 排序，行剥掉纳入/
     * 规则语义（subtitle 与徽标是工作区语义，在此无意义）。已知失败与未知异常都收进
     * Result.err，toast 归 hook。
     */
    // nm-style: keep-public — reload 数据流（listDir / ls + 行映射）的唯一编排点，单点是消费 hook 的正常形态
    async reloadRows(p: ReloadRowsParams): Promise<Result<MappedVfsRow[], unknown>> {
        const {workplaceRootPath, path} = p;
        try {
            if (workplaceRootPath == null) {
                const listed = await this.vfsService.ls(path);
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                const mapped = listed.value.map(VfsRowMapper.mapVfsEntryMeta);
                return Result.ok(VfsDirectChildrenOrder.sortOrphanEntries(mapped).map(row => ({...row, subtitle: '', badge: null})));
            }
            // 重拉本身就是文件变动后的刷新信号：每次重拉重新 tree + evaluate，列表行从新视图推导。
            const entries = await this.vfsService.tree(workplaceRootPath);
            if (!entries.ok) {
                return Result.err(entries.error);
            }
            const rules = await this.coreSmartSortRule.queryByParams({});
            if (!rules.ok) {
                return Result.err(rules.error);
            }
            const compiled = WorkplaceEval.compileSmartSortRules(rules.value);
            if (!compiled.ok) {
                return Result.err(compiled.error);
            }
            const evaluated = WorkplaceEval.evaluate(workplaceRootPath, entries.value, compiled.value);
            if (!evaluated.ok) {
                return Result.err(evaluated.error);
            }
            const listed = WorkplaceEval.listDir(evaluated.value, path);
            if (!listed.ok) {
                return Result.err(listed.error);
            }
            return Result.ok(listed.value.map(entry => VfsRowMapper.mapDirEntry(entry)));
        } catch (error) {
            return Result.err(error);
        }
    }
}
