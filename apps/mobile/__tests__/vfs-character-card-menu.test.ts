/**
 * T-MM1 / T-MM5 / T-MM2 入口：导入导出菜单收敛后的源码契约（菜单项同源常量 +
 * 第三张导入形式 sheet + 三分支文案独立）。
 *
 * Step 13 起按新归属分散：菜单常量与 sheet 装配在 ui/vfs-file-manager 纯组件，
 * 确认文案 builder 在 lib/manager/vfs-file.manager，Alert 编排在
 * lib/hooks/useVfsFileManager。周事维度由 vfs-file-manager.* 系列 TestRenderer
 * 测试覆盖，此处保留源码契约（tests/G-3 豁免）。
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

const UI_SRC = 'src/ui/vfs-file-manager/VfsFileManager.tsx';
const HOOK_SRC = 'src/lib/hooks/useVfsFileManager.ts';
const MANAGER_SRC = 'src/lib/manager/vfs-file.manager.ts';

describe('vfs 导入导出菜单源码契约（vfs-import-export-menu / Step 5）', () => {
    it('T-MM1：「导入」「导出」为模块级同源常量，旧三项字面量全部退役', () => {
        const src = readSrc(UI_SRC);
        // 同源常量：一份 items，行菜单与 more 菜单各引用一次（i18n 后锁 coreT 形态+键名，文案由 catalog 保证）。
        expect(src).toContain(
            `const IMPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.import"}), action: 'import'};`,
        );
        expect(src).toContain(
            `const EXPORT_MENU_ITEM: SheetMenuItem = {label: coreT({key: "ui.common.export"}), action: 'export'};`,
        );
        // 两处菜单各引用同源常量（不再是两套字面量）。
        expect(src.match(/EXPORT_MENU_ITEM,/g)?.length).toBe(3);
        expect(src.match(/IMPORT_MENU_ITEM,/g)?.length).toBe(2);
        // 旧三项（导出 ZIP / 导入 ZIP / 导入角色卡）与其 action 全部退役。
        expect(src).not.toContain("label: '导出 ZIP'");
        expect(src).not.toContain("label: '导入 ZIP'");
        expect(src).not.toContain("label: '导入角色卡'");
        expect(src).not.toContain("action: 'export-zip'");
        expect(src).not.toContain("action: 'import-zip'");
        expect(src).not.toContain("action: 'import-character-card'");
    });

    it('T-MM4：第三张 BottomSheetMenu 是导入形式三选（单文件 / ZIP 包 / 角色卡）', () => {
        const src = readSrc(UI_SRC);
        expect(src).toContain('const IMPORT_FORM_SHEET_TITLE = coreT({key: "ui.common.import"});');
        expect(src).toContain('const IMPORT_FORM_SHEET_ITEMS: SheetMenuItem[] = [');
        expect(src).toContain(`{label: coreT({key: "ui.vfs.import_kind_file"}), action: 'file'}`);
        expect(src).toContain(`{label: coreT({key: "ui.vfs.import_kind_zip"}), action: 'zip'}`);
        expect(src).toContain(`{label: coreT({key: "ui.vfs.import_kind_card"}), action: 'character-card'}`);
        // 三张 sheet 同时在场（第三张 visible 绑导入形式选择）。
        expect(src.match(/<BottomSheetMenu/g)?.length).toBe(3);
        expect(src).toContain('visible={!fm.readOnly && fm.importSheetOpen}');
        expect(src).toContain('title={IMPORT_FORM_SHEET_TITLE}');
        // readOnly 下三项 sheet items 必须为空（只读屏不留写入口）。
        const flat = flatSrc(UI_SRC);
        expect(flat).toContain(
            'const importFormSheetItems: SheetMenuItem[] = fm.readOnly ? [] : IMPORT_FORM_SHEET_ITEMS;',
        );
        // 新 state 进 dismissAllOverlays（hook），切 Tab 不残留。
        expect(flatSrc(HOOK_SRC)).toContain('setImportSheetTarget(null); batch.exit();');
    });

    it('T-MM5：导入三种形式的确认文案各自独立（zip / 角色卡 / 单文件）', () => {
        const manager = readSrc(MANAGER_SRC);
        // 三份文案语义各异（i18n 后锁三份 coreT 取模板的调用形态+键名+占位实参）：
        // ZIP 覆盖全部文件、角色卡只覆盖同名角色卡、单文件报数量。
        expect(manager).toContain('function zipImportConfirmCopy(path: string)');
        expect(manager).toContain('function characterCardImportConfirmCopy(path: string)');
        expect(manager).toContain(
            'function singleFileImportConfirmCopy(conflictCount: number)',
        );
        expect(manager).toContain(`coreT({key: "ui.vfs.import_overwrite_confirm", params: {target: importTargetLabel(path)}})`);
        expect(manager).toContain(`coreT({key: "ui.vfs.import_card_confirm", params: {target: importTargetLabel(path)}})`);
        expect(manager).toContain(`coreT({key: "ui.vfs.conflict_confirm", params: {count: conflictCount}})`);
        // 二进制跳过明示（D6，i18n 后锁 skipped 分支的 coreT 形态+键名）。
        expect(manager).toContain(`coreT({key: "ui.vfs.single_import_skipped", params: {count: skippedBinary.length}})`);

        const hook = readSrc(HOOK_SRC);
        const flatHook = flatSrc(HOOK_SRC);
        // runImport 按 kind 选文案（不再与角色卡共用 zipImportConfirmCopy）。
        expect(flatHook).toContain(
            "kind === 'zip' ? VfsFileManagerManager.zipImportConfirmCopy(targetPath) : VfsFileManagerManager.characterCardImportConfirmCopy(targetPath);",
        );
        expect(hook).toContain('Alert.alert(title, confirmCopy, [');
        expect(hook).toContain(`coreT({key: "ui.vfs.zip_import_done"})`);
        expect(hook).toContain(`coreT({key: "ui.vfs.card_import_done"})`);
        // 单文件分支独立 Alert：needs-confirm 才问，确认回调走服务挂上来的 confirm。
        expect(flatHook).toContain(
            `coreT({key: "ui.vfs.import_single_title"}), VfsFileManagerManager.singleFileImportConfirmCopy(conflictCount),`,
        );
        expect(hook).toContain('const {conflictCount, confirm} = result;');
        expect(hook).toContain('const applied = await confirm();');
        expect(flatHook).toContain(
            'VfsSingleFileService.importFile(runtime, scope, {targetDir: targetPath});',
        );
    });

    it('T-MM2/T-MM5：导出收敛为单一 runExport(kind, targetPath)，守卫与 toast 骨架共用', () => {
        const hook = readSrc(HOOK_SRC);
        const flatHook = flatSrc(HOOK_SRC);
        // 旧的两份复制已退役，只剩单一 runExport(kind: 'zip' | 'file', targetPath)。
        expect(hook).not.toContain('runExportZip');
        expect(hook).not.toContain('runExportFile');
        expect(hook).toContain(
            "const runExport = useCallback((kind: 'zip' | 'file', targetPath: string) => {",
        );
        // 行菜单：按行类型选 kind（file 行单文件，其余 ZIP），路径恒为 menuPath。
        expect(flatHook).toContain(
            "runExport(menuRow.kind === 'file' ? 'file' : 'zip', menuPath);",
        );
        // more 菜单只出现在目录列表，目标恒为当前目录 → ZIP。
        expect(flatHook).toContain("runExport('zip', currentPath);");
        // 守卫改名 exporting：两个分支共用同一把（收敛后计数为 1）。
        expect(hook).not.toContain('exportingZip');
        expect(flatHook.match(/if \(exporting\) \{ return; \}/g)?.length).toBe(1);
        // 服务调用与成功文案：形参名钉死为 targetPath（收敛后不再叫 logicalPath）。
        expect(flatHook).toContain(
            'kind === \'zip\' ? VfsZipService.exportZip(runtime, scope, {directoryPath: targetPath}) : VfsSingleFileService.exportFile(runtime, scope, targetPath);',
        );
        expect(hook).not.toContain('VfsSingleFileService.exportFile(runtime, scope, logicalPath)');
        expect(hook).toContain(`coreT({key: "ui.vfs.file_saved_location"})`);
        expect(hook).toContain(`coreT({key: "ui.common.zip_saved"})`);
    });

    it('format-error 走 AppError 统一分支', () => {
        const src = readSrc('src/errors/format-error.ts');
        // 错误类已退役（AppErrorOps.is 判 key 收窄），不再有 instanceof 类分支。
        expect(src).toContain('AppErrorOps.is(error');
        expect(src).not.toContain('instanceof AppError');
        expect(src).not.toContain('CharacterCardError');
    });
});

describe('T-U3：ui/vfs-file-manager 纯组件静态断言', () => {
    it('VfsFileManager.tsx 与 styles.ts 不含颜色字面量、不含 useRuntime / Alert 调用', () => {
        for (const part of [UI_SRC, 'src/ui/vfs-file-manager/styles.ts']) {
            const src = readSrc(part);
            expect(src).not.toContain("'#");
            expect(src).not.toContain('"#');
            expect(src).not.toContain('useRuntime');
            expect(src).not.toMatch(/Alert[.]/);
        }
    });

    it('TemplatePullButton / TemplatePushButton 不含 useRuntime、不 import runtime', () => {
        for (const part of [
            'src/ui/vfs-file-manager/TemplatePullButton.tsx',
            'src/ui/vfs-file-manager/TemplatePushButton.tsx',
        ]) {
            const src = readSrc(part);
            expect(src).not.toContain('useRuntime');
            expect(src).not.toMatch(/from\s+'[^']*runtime/);
            expect(src).not.toMatch(/from\s+'@\/hooks\//);
        }
    });
});
