/**
 * 文件列表的装配流程实现：有 workplace 的工作区子树一次 `workplace.listDir` 拿齐
 * 排序、纳入元数据与文件数；无 workplace 的宿主（全部文件页、技能详情页
 * meta 子树）保持 `vfs.list` 权威源 + 客户端 orphan 排序。core 服务对象经 deps
 * 懒解析（登记行 vfsList 注入），workplace 按 workplaceRootPath 现建，本模块
 * 不持 runtime。端口面见 `../port/vfs-list.port.ts`。
 */
import {Result} from '@novel-master/core/common';
import {VfsRowMapper} from '@/lib/logic/vfs/vfs-row-mapper';
import type {MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import {VfsDirectChildrenOrder} from '../../../logic/vfs/vfs-direct-children-order';
import type {ReloadRowsParams, VfsListService, VfsListServiceDeps} from '../port/vfs-list.port';

// nm-style: keep-bare: 工厂+类型族(skill 5.3 例外)
/** vfsList 行的工厂：deps 由登记行注入（懒解析），service 不自己取 runtime。 */
export function createVfsListManager(deps: VfsListServiceDeps): VfsListService {
    return {
    /**
   * reload 数据流：有 workplace 走一次 listDir（顺序即 core 排序结果，徽标/副
   * 标题/纳入元数据随行携带）；无 workplace 走 vfs.list（权威源）+ orphan 排序，
   * 行剥掉纳入/规则语义（subtitle 与徽标是工作区语义，在此无意义）。已知失败与
   * 未知异常都收进 Result.err，toast 归 hook。
   */
    // nm-style: keep-public — reload 数据流（listDir / vfs.list + 行映射）的唯一编排点，单点是消费 hook 的正常形态
    async reloadRows(p: ReloadRowsParams): Promise<Result<MappedVfsRow[], unknown>> {
        const {workplaceRootPath, path, labelByPath} = p;
        const workplace = workplaceRootPath != null ? deps.workplace(workplaceRootPath) : null;
        try {
            if (workplace == null) {
                const listed = await deps.vfs().list(path);
                if (!listed.ok) {
                    return Result.err(listed.error);
                }
                // 面包屑名字缓存：记录带 label 的合成目录行（项目/会话名）。
                for (const entry of listed.value) {
                    if (entry.label != null) {
                        labelByPath.set(entry.path, entry.label);
                    }
                }
                const mapped = listed.value.map(VfsRowMapper.mapVfsListEntry);
                const ordered = VfsDirectChildrenOrder.sortOrphanEntries(mapped, null);
                return Result.ok(ordered.map(row => ({...row, subtitle: '', badge: null})));
            }
            const listed = await workplace.listDir(path);
            if (!listed.ok) {
                return Result.err(listed.error);
            }
            return Result.ok(listed.value.map(VfsRowMapper.mapDirEntry));
        } catch (error) {
            return Result.err(error);
        }
    },
    };
}
