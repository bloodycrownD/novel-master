/**
 * 三种导入（ZIP / 角色卡 / 单文件）的确认与成功文案：三种格式语义各异，文案
 * 独立不共用。core 服务对象不进来，纯文案映射（spec D9）。
 */
import {coreT} from '@/lib/infra/i18n/core';

/** 导入目标目录在确认文案里的写法：根路径说人话，其余带引号原样。 */
function importTargetLabel(path: string): string {
    return path === '/' ? coreT({key: "ui.vfs.target_root_quoted"}) : `「${path}」`;
}

export namespace VfsImportCopy {
    /** ZIP 导入：覆盖目标目录下全部文件。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function zipImportConfirmCopy(path: string): string {
        return coreT({key: "ui.vfs.import_overwrite_confirm", params: {target: importTargetLabel(path)}});
    }

    /** 角色卡导入：只覆盖目标目录下的同名角色卡文件（与 ZIP 文案语义不同）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function characterCardImportConfirmCopy(path: string): string {
        return coreT({key: "ui.vfs.import_card_confirm", params: {target: importTargetLabel(path)}});
    }

    /** 单文件导入的同名覆盖确认文案（数量来自 core 报的 conflicts 条数）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function singleFileImportConfirmCopy(conflictCount: number): string {
        return coreT({key: "ui.vfs.conflict_confirm", params: {count: conflictCount}});
    }

    /** 单文件导入成功 toast；core 报的跳过计数非零时明示跳过数（spec D6）。 */
    // nm-style: keep-public — vfs-character-card-menu.test.ts 锁文案接线，测试锁名
    export function singleFileImportToast(skipped: number): string {
        return skipped > 0 ? coreT({key: "ui.vfs.single_import_skipped", params: {count: skipped}}) : coreT({key: "ui.vfs.single_import_done"});
    }
}
