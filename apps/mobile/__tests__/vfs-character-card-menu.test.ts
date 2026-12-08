/**
 * T-MM1 / T-MM5 / T-MM2 入口：导入导出菜单收敛后的源码契约（菜单项同源常量 +
 * 第三张导入形式 sheet + 三分支文案独立）。
 *
 * Step 13 起按新归属分散：菜单常量与 sheet 装配在 ui/vfs-file-manager 纯组件；
 * Step 7 拆壳后确认文案 builder 在 lib/logic/vfs/vfs-import-copy（VfsImportCopy），
 * 确认编排按关注点拆进 lib/hooks/vfs 的子 hook（导入导出在 useVfsTransfer，
 * 经编排壳的 askConfirm 弹统一 ConfirmDialog）。周事维度由 vfs-file-manager.*
 * 系列 TestRenderer 测试覆盖，此处保留源码契约（tests/G-3 豁免）。
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const root = join(__dirname, '..');

function readSrc(...parts: string[]): string {
    return readFileSync(join(root, ...parts), 'utf8');
}

/**
 * 压掉换行与缩进后比对：跨行源码片段（多行三元、多行对象）逐字 toContain 太脆，
 * 排版一改就假红，这里统一归一空白后再断言接线。
 */
function flatSrc(...parts: string[]): string {
    return readSrc(...parts).replace(/\s+/g, ' ');
}

const UI_SRC = 'src/components/vfs/VfsFileManager.tsx';
const HOOK_SRC = 'src/lib/hooks/vfs/useVfsFileManager.ts';
const TRANSFER_SRC = 'src/lib/hooks/vfs/useVfsTransfer.ts';
const ENTRY_SRC = 'src/lib/hooks/vfs/useVfsEntryActions.ts';
const IMPORT_COPY_SRC = 'src/lib/logic/vfs/vfs-import-copy.ts';

describe('vfs 导入导出菜单源码契约（vfs-import-export-menu / Step 5）', () => {
    it('T-MM1：「导入」「导出」为模块级同源常量，旧三项字面量全部退役', () => {
        const src = readSrc(UI_SRC);
        // 同源常量：一份 items，行菜单与 more 菜单各引用一次（i18n 后锁 coreT 形态+键名+单线图标名，文案由 catalog 保证）。
        expect(src).toContain(
            `const IMPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.import"}), action: 'import', line: 'import'};`,
        );
        expect(src).toContain(
            `const EXPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.export"}), action: 'export', line: 'export'};`,
        );
        // Step 11 起 more 菜单装配挪进 hook（useVfsFileManager），组件内只剩行菜单引用同源常量：
        // dir 行导出 + file 行导出各一次；导入项以 spread 带 subMenu。
        expect(src.match(/EXPORT_MENU_ITEM,/g)?.length).toBe(2);
        expect(src.match(/IMPORT_MENU_ITEM,/g)?.length).toBe(1);
        // 旧三项（导出 ZIP / 导入 ZIP / 导入角色卡）与其 action 全部退役。
        expect(src).not.toContain("label: '导出 ZIP'");
        expect(src).not.toContain("label: '导入 ZIP'");
        expect(src).not.toContain("label: '导入角色卡'");
        expect(src).not.toContain("action: 'export-zip'");
        expect(src).not.toContain("action: 'import-zip'");
        expect(src).not.toContain("action: 'import-character-card'");
    });

    it('T-MM4：导入形式三选（单文件 / ZIP 包 / 角色卡）是导入项的一层 subMenu', () => {
        const src = readSrc(UI_SRC);
        expect(src).toContain('const IMPORT_FORM_SHEET_TITLE = coreT({key: "ui.common.import"});');
        expect(src).toContain(`{form: 'file', label: coreT({key: "ui.vfs.import_kind_file"}), line: 'doc'}`);
        expect(src).toContain(`{form: 'zip', label: coreT({key: "ui.vfs.import_kind_zip"}), line: 'package'}`);
        expect(src).toContain(`{form: 'character-card', label: coreT({key: "ui.vfs.import_kind_card"}), line: 'user'}`);
        // 只剩独立形态的 moreMenu 一张 sheet（宿主形态的「更多」是批量胶囊的底部卡片，两种形态的
        // 导入形式都是居中的选项弹窗，都不占 sheet）。
        expect(src.match(/<BottomSheetMenu/g)?.length).toBe(1);
        // 行菜单的「导入」项以 subMenu 承接三选；显隐按目标路径精确匹配（传输中带 disabled 置灰）。
        const flat = flatSrc(UI_SRC);
        expect(flat).toContain('visible: fm.importSheetTarget != null && fm.importSheetTarget === rowImportTarget');
        expect(flat).toContain('const rowImportItem: SheetMenuItem = { ...IMPORT_MENU_ITEM, disabled: transferBusy, subMenu: {');
        // readOnly 下子菜单 items 必须为空（只读屏不留写入口）。
        expect(flat).toContain('items: fm.readOnly ? [] : toSheetItems(IMPORT_FORM_CHOICES.map(');
        // 导入形式三选由居中的选项弹窗承接：行菜单（目标 = 行路径）与宿主「更多」（目标 = 当前目录）共用，收尾走 onImportSheetClose。
        expect(flat).toContain('<ChoiceDialog visible={fm.importSheetTarget != null && (fm.importSheetTarget === rowImportTarget || (actionsInHost && fm.importSheetTarget === fm.currentPath))}');
        expect(flat).toContain('onDismiss={fm.actions.onImportSheetClose}');
        // 新 state 进 dismissAllOverlays（壳组合子 hook 的关闭口 + batch.exit），切 Tab 不残留。
        expect(flatSrc(HOOK_SRC)).toContain('closeOverlays(); closeImportSheet(); exitBatch();');
    });

    it('T-MM5：导入三种形式的确认文案各自独立（zip / 角色卡 / 单文件），按格式在两段式首调后弹出', () => {
        const importCopy = readSrc(IMPORT_COPY_SRC);
        // 三份文案语义各异（i18n 后锁三份 coreT 取模板的调用形态+键名+占位实参）：
        // ZIP 覆盖全部文件、角色卡只覆盖同名角色卡、单文件报数量。
        // （nm-code-style 对象化：namespace 收敛成 const 对象后，三个 builder 是
        // VfsImportCopy 的方法成员，签名断言随新形态。）
        expect(importCopy).toContain('zipImportConfirmCopy(path: string): string {');
        expect(importCopy).toContain('characterCardImportConfirmCopy(path: string): string {');
        expect(importCopy).toContain(
            'singleFileImportConfirmCopy(conflictCount: number): string {',
        );
        expect(importCopy).toContain(`coreT({key: "ui.vfs.import_overwrite_confirm", params: {target: importTargetLabel(path)}})`);
        expect(importCopy).toContain(`coreT({key: "ui.vfs.import_card_confirm", params: {target: importTargetLabel(path)}})`);
        expect(importCopy).toContain(`coreT({key: "ui.vfs.conflict_confirm", params: {count: conflictCount}})`);
        // 二进制跳过明示（D6，i18n 后锁 skipped 分支的 coreT 形态+键名；Step 12 起计数来自 core done.skipped）。
        expect(importCopy).toContain(`coreT({key: "ui.vfs.single_import_skipped", params: {count: skipped}})`);

        const transfer = readSrc(TRANSFER_SRC);
        const flatTransfer = flatSrc(TRANSFER_SRC);
        // 两段式（Step 12）：confirmImport 按 format 选文案（既有三份文案不变）。
        expect(flatTransfer).toContain(
            "if (format === 'zip') { return {title: coreT({key: \"ui.vfs.import_zip_title\"}), copy: VfsImportCopy.zipImportConfirmCopy(targetPath)}; }",
        );
        expect(flatTransfer).toContain(
            "if (format === 'character-card') { return {title: coreT({key: \"ui.vfs.import_card_title\"}), copy: VfsImportCopy.characterCardImportConfirmCopy(targetPath)}; }",
        );
        expect(flatTransfer).toContain(
            'return {title: coreT({key: "ui.vfs.import_single_title"}), copy: VfsImportCopy.singleFileImportConfirmCopy(conflicts.length)};',
        );
        // 确认框走编排壳的 askConfirm（统一 ConfirmDialog）：Alert 已退役，取消收尾（end）保留。
        expect(transfer).toContain('askConfirm({');
        expect(transfer).toContain('onCancel: end');
        expect(transfer).not.toMatch(/Alert[.]/);
        expect(transfer).toContain(`coreT({key: "ui.vfs.zip_import_done"})`);
        expect(transfer).toContain(`coreT({key: "ui.vfs.card_import_done"})`);
        // 首调未确认探测冲突，确认后同一份字节二次调用（confirmed: true）；写口经
        // VfsRepositoryApi（hooks→service 分层收口：io 由 service 层注入，hook 不再触
        // repository 与 RuntimeHolder）。
        expect(flatTransfer).toContain(
            'const first = await VfsRepositoryApi.importBytes({format, targetDir: targetPath, bytes, fileName, confirmed: false});',
        );
        expect(flatTransfer).toContain(
            'const applied = await VfsRepositoryApi.importBytes({format, targetDir: targetPath, bytes, fileName, confirmed: true});',
        );
    });

    it('T-MM2/T-MM5：导出收敛为单一 runExport(kind, targetPath, batchPaths?)，守卫与 toast 骨架共用', () => {
        const transfer = readSrc(TRANSFER_SRC);
        const flatTransfer = flatSrc(TRANSFER_SRC);
        // 旧的两份复制已退役，只剩单一 runExport 入口；MEXP 多选导出以可选第三参 batchPaths 承接。
        expect(transfer).not.toContain('runExportZip');
        expect(transfer).not.toContain('runExportFile');
        expect(transfer).toContain(
            "const runExport = useCallback((kind: 'zip' | 'file', targetPath: string, batchPaths?: readonly string[]) => {",
        );
        // 行菜单（entryActions）：按行类型选 kind（file 行单文件，其余 ZIP），路径恒为 menuPath。
        expect(flatSrc(ENTRY_SRC)).toContain(
            "runExport(menuRow.kind === 'file' ? 'file' : 'zip', menuPath);",
        );
        // more 菜单只出现在目录列表，目标恒为当前目录 → ZIP。
        expect(flatSrc(ENTRY_SRC)).toContain("runExport('zip', currentPath);");
        // 守卫换成 begin（Step 12 起与导入 / 模板同步共用一把 in-flight）。
        expect(transfer).not.toContain('exportingZip');
        expect(transfer).not.toContain('const [exporting');
        expect(flatTransfer.match(/if \(!begin\(\{kind: 'export'\}\)\) \{ return; \}/g)?.length).toBe(1);
        // 服务调用与成功文案：经 VfsRepositoryApi.exportBytes（统一路径模型：无 scope / projects
        // 形参；hooks→service 分层收口后 hook 只见 service 出口）；batchPaths 非空带 paths 走
        // 多选 zip（MEXP），收参分流由 vfs-more-export-batch 运行时断言覆盖。
        expect(flatTransfer).toContain('VfsRepositoryApi.exportBytes(params)');
        expect(transfer).not.toContain('VfsSingleFileService.exportFile(runtime, scope, logicalPath)');
        expect(transfer).toContain(`coreT({key: "ui.vfs.file_saved_location"})`);
        expect(transfer).toContain(`coreT({key: "ui.common.zip_saved"})`);
    });

    it('format-error 走 AppError 统一分支', () => {
        const src = readSrc('src/lib/errors/format-error.ts');
        // 错误类已退役（AppErrorOps.is 判 key 收窄），不再有 instanceof 类分支。
        expect(src).toContain('AppErrorOps.is(error');
        expect(src).not.toContain('instanceof AppError');
        expect(src).not.toContain('CharacterCardError');
    });
});

describe('T-U3：ui/vfs-file-manager 纯组件静态断言', () => {
    it('VfsFileManager.tsx 与 VfsRow.tsx 不含颜色字面量、不含 useRuntime / Alert 调用', () => {
        // styles.ts 已并入 VfsFileManager.tsx（mobile-03 Step 9），行样式随 VfsRow 走。
        for (const part of [UI_SRC, 'src/ui/vfs-file-manager/VfsRow.tsx']) {
            const src = readSrc(part);
            expect(src).not.toContain("'#");
            expect(src).not.toContain('"#');
            expect(src).not.toContain('useRuntime');
            expect(src).not.toMatch(/Alert[.]/);
        }
    });

    it('TemplateSyncButton 不含 useRuntime、不 import runtime', () => {
        for (const part of ['src/ui/vfs-file-manager/TemplateSyncButton.tsx']) {
            const src = readSrc(part);
            expect(src).not.toContain('useRuntime');
            expect(src).not.toMatch(/from\s+'[^']*runtime/);
            expect(src).not.toMatch(/from\s+'@\/hooks\//);
        }
    });
});
