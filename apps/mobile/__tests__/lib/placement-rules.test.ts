/**
 * 放置规则：重构过的功能（features/、ui/、shell/、lib/）不许引用老目录的界面层（components/、screens/）。
 * 读源文件扫 import 说明文，新增违规文件会直接点名。
 */
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from '@jest/globals';

const SRC = path.resolve(__dirname, '../../src');
const REFACTORED_DIRS = ['features', 'ui', 'shell', 'lib'];
// 相对路径只认连退三级以上：features/<f>/<层>/ 下退一级或两级是功能自己的 components/。
const OLD_UI_IMPORT = /from\s+['"](?:@\/(?:components|screens)\/|(?:\.\.\/){3,}(?:components|screens)\/)/;

function listSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

describe('目录放置规则', () => {
    it('重构过的目录不引用老目录的界面层', () => {
        const offenders = REFACTORED_DIRS.flatMap((dir) => listSourceFiles(path.join(SRC, dir)))
            .filter((file) => OLD_UI_IMPORT.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('toast 的 hook 住在 lib/，取色页从那里引入', () => {
        expect(fs.readFileSync(path.join(SRC, 'lib/toast/toast-context.tsx'), 'utf8')).toMatch(/export function useToast\(/);
        expect(fs.readFileSync(path.join(SRC, 'features/appearance/screens/ThemePickerScreen.tsx'), 'utf8')).toContain("from '@/lib/toast/toast-context'");
    });
});
