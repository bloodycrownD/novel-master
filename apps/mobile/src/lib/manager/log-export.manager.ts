/**
 * 诊断日志导出（logger-normalization T3 / spec 4.5，service-rules §5.5 改类；
 * 同层依赖整改【服务依赖零件跨目录】随搬 lib/manager：类名 LogExportManager，
 * 逻辑一行不动）。
 *
 * 把 `<filesDir>/logs/*.log` 合并成单个 `.txt` 交给系统「另存为」：
 * 每个文件前加 `===== <文件名> (<字节>) =====` 分隔头；总量超过 8MB 时
 * 从最旧的文件开始丢弃，并在头部写明丢了几个。
 */
import {Encoding, Number} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import type {LogExport as LogExportPort} from '@/lib/service/storage/port/storage.port';

/** 导出内容总字节上限；超出时从最旧的文件开始丢。 */
const MAX_EXPORT_BYTES = 8 * 1024 * 1024;

export class LogExportManager implements LogExportPort {
    // 依赖构造参数改取值属性：文件/文档两仓储每代经登记表现取，不存字段。
    private get fileIoRepository() { return Container.get('fileIoRepository'); }
    private get documentIoRepository() { return Container.get('documentIoRepository'); }

    // nm-style: keep-public — 独立 IO 管线（读日志目录 + 8MB 截断 + 系统保存框），屏幕只负责按钮状态。
    async export(): Promise<'saved' | 'cancelled'> {
        const fs = this.fileIoRepository.blobFs();
        const dir = `${fs.dirs.DocumentDir}/logs`;
        const files: {name: string; text: string; bytes: number; mtimeMs: number}[] = [];
        for (const name of (await fs.ls(dir).catch(() => [])) ?? []) {
            if (!name.endsWith('.log')) {
                continue;
            }
            const path = `${dir}/${name}`;
            const raw = await fs.readFile(path, 'utf8').catch(() => null);
            if (raw == null) {
                continue;
            }
            const text = String(raw);
            const stat = await fs.stat(path).catch(() => null);
            files.push({name, text, bytes: stat?.size ?? Encoding.utf8ByteLength(text), mtimeMs: stat?.lastModified ?? 0});
        }
        // 新→旧：超限时截断的总是更旧的那批；拼接时再翻回旧→新，读起来按时间顺序。
        files.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
        const kept: typeof files = [];
        let total = 0;
        for (const file of files) {
            if (total + file.bytes > MAX_EXPORT_BYTES) {
                break;
            }
            kept.push(file);
            total += file.bytes;
        }
        const dropped = files.length - kept.length;
        const header = dropped > 0 ? `[truncated: dropped ${dropped} file(s)]\n` : '';
        const sections = [...kept].reverse().map(file => `===== ${file.name} (${file.bytes}) =====\n${file.text}${file.text.endsWith('\n') ? '' : '\n'}`);
        const body = header + sections.join('');
        const now = new Date();
        const fileName = `nm-logs-${now.getFullYear()}${Number.pad2(now.getMonth() + 1)}${Number.pad2(now.getDate())}-${Number.pad2(now.getHours())}${Number.pad2(now.getMinutes())}${Number.pad2(now.getSeconds())}.txt`;
        return this.documentIoRepository.exportBytes({
            fileName,
            mimeType: 'text/plain',
            write: async tmpPath => {
                await fs.writeFile(tmpPath, body, 'utf8');
            },
        });
    }
}
