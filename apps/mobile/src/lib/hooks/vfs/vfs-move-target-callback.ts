/**
 * 批量移动目标目录页（VfsMoveTarget）的确认回调存取（模块级单槽）。
 *
 * 「移动」入口（批量胶囊 / BatchBar）写：把「确认目标目录后回宿主执行移动」的
 * 回调写进槽，再导航到选择页；选择页挂载时读走（读后即清）。回调收目标目录的
 * 树内绝对路径，宿主侧执行 moveBatch 并收尾（退出多选、刷新清单）。
 * 函数不进路由参数，范式同 `file-editor-saved-callback`。
 */
import {CallbackSlot} from '@/lib/platform/callback-slot';

/** 模块级单槽：每次进选择页覆盖写入，选择页挂载读走。 */
export const vfsMoveTargetSlot = CallbackSlot.create<(targetDir: string) => void>();
