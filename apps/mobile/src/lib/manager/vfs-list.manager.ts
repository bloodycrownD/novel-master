/**
 * 文件列表的装配流程：有 workplace 的逻辑 scope 一次 `workplace.listDir` 拿齐
 * 排序、纳入元数据与文件数；无 workplace 的宿主（全库模板页物理树、技能详情页
 * meta 域 VFS）保持 `vfs.list` 权威源 + 客户端 orphan 排序。core 服务对象一律由
 * 调用方（hook / service）以参数注入，本模块不持 runtime。
 */
import {Result} from '@novel-master/core/errors';
import type {PhysicalVfsService, VfsService} from '@novel-master/core/vfs';
import type {WorkplaceService} from '@novel-master/core/workplace';
import {VfsRowMapper, type MappedVfsRow} from '@/lib/vfs/vfs-row-mapper';
import {VfsDirectChildrenOrder} from '@/lib/vfs/vfs-direct-children-order';

/** {@link VfsListManager.reloadRows} 的参数：scope 对应的服务对象与目标目录。 */
type ReloadRowsParams = {
    readonly vfs: VfsService | PhysicalVfsService;
    /** 非工作区域（技能目录等）不传：列表退化为纯 VFS 排序。 */
    readonly workplace?: WorkplaceService | null;
    readonly path: string;
    /** 面包屑名字缓存：无 workplace 分支的合成目录行（项目/会话名）逐段累积进去。 */
    readonly labelByPath: Map<string, string>;
};

export namespace VfsListManager {
    /**
   * reload 数据流：有 workplace 走一次 listDir（顺序即 core 排序结果，徽标/副
   * 标题/纳入元数据随行携带）；无 workplace 走 vfs.list（权威源）+ orphan 排序，
   * 行剥掉纳入/规则语义（subtitle 与徽标是工作区语义，在此无意义）。已知失败与
   * 未知异常都收进 Result.err，toast 归 hook。
   */
    // nm-style: keep-public — reload 数据流（listDir / vfs.list + 行映射）的唯一编排点，单点是消费 hook 的正常形态
    export async function reloadRows(p: ReloadRowsParams): Promise<Result<MappedVfsRow[], unknown>> {
        const {vfs, workplace, path, labelByPath} = p;
        try {
            if (workplace == null) {
                const listed = await vfs.list(path);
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
    }
}
