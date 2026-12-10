/**
 * 文件列表装配流程服务端口：有 workplace 的工作区子树一次 `workplace.listDir` 拿齐
 * 排序、纳入元数据与文件数；无 workplace 的宿主（全部文件页、技能详情页
 * meta 子树）保持 `vfs.list` 权威源 + 客户端 orphan 排序。排序与标签查询经
 * deps.workplaceOps 注入（查询走服务），业务参数随调用传入（住
 * `impl/vfs-list.service.ts`）。
 */
import {type Result} from '@novel-master/core/common';
import {type VfsService} from '@novel-master/core/service/vfs';
import {type DefaultWorkplaceService} from '@novel-master/core/service/workplace';
import type {MappedVfsRow} from '@/lib/model/vfs/vfs-row';
import type {VfsRowLabels} from '@/lib/logic/vfs/vfs-row-mapper';
import type {VfsOrphanSortOrder} from '@/lib/logic/vfs/vfs-direct-children-order';

/** workplace 规则操作查询的注入形状（core WorkplaceOpsService 排序 + 标签成员的本地结构化镜像）。 */
export type VfsListWorkplaceOps = VfsOrphanSortOrder & VfsRowLabels;

/** vfsList 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsList 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsListServiceDeps {
    /** 单树 VFS 工厂：无 workplace 分支的权威源每次现建实例（镜像 runtime.vfs()）。 */
    readonly vfs: () => VfsService;
    /** 工作区服务工厂：有值分支按根路径现建（镜像 runtime.workplace）。 */
    readonly workplace: (rootPath: string) => DefaultWorkplaceService;
    /** workplace 规则操作查询（装配注入 core WorkplaceOpsService 单例）：orphan 排序与行标签的查询收口。 */
    readonly workplaceOps: VfsListWorkplaceOps;
}

/** {@link VfsListService.reloadRows} 的参数：目标目录与工作区归属。 */
export type ReloadRowsParams = {
    /** 工作区子树根：传入走一次 listDir；非工作区子树（技能目录等）不传：列表退化为纯 VFS 排序。 */
    readonly workplaceRootPath?: string;
    readonly path: string;
    /** 面包屑名字缓存：无 workplace 分支的合成目录行（项目/会话名）逐段累积进去。 */
    readonly labelByPath: Map<string, string>;
};

export interface VfsListService {
    /**
   * reload 数据流：有 workplace 走一次 listDir（顺序即 core 排序结果，徽标/副
   * 标题/纳入元数据随行携带）；无 workplace 走 vfs.list（权威源）+ orphan 排序，
   * 行剥掉纳入/规则语义（subtitle 与徽标是工作区语义，在此无意义）。已知失败与
   * 未知异常都收进 Result.err，toast 归 hook。
   */
    // nm-style: keep-public — reload 数据流（listDir / vfs.list + 行映射）的唯一编排点，单点是消费 hook 的正常形态
    reloadRows(p: ReloadRowsParams): Promise<Result<MappedVfsRow[], unknown>>;
}
