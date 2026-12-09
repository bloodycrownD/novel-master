/**
 * Mobile YAML 导入导出的公共编排（agents / stats-rules 两个域共用）。
 *
 * 选择器的 save/pick/keepLocalCopy 编排统一走 `document-io`；
 * 具体每个 schema 的 decode/encode 和落库逻辑交给调用方以回调注入，避免
 * 把业务知识塞进这层。错误归一由 core 的 `Errors.normalizeYaml` 提供，
 * 调用方直接从 `@novel-master/core/common` 取。
 *
 * spec service-composition §5.2：静态对象改工厂（deps 懒解析），登记行
 * yamlDocumentManager = pick('documentIoRepo','fileIoRepo')（lib/service/registry.ts）。
 */
import {types} from '@react-native-documents/picker';
import {Result, AppError} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import type {DocumentIoPort, PickLocalFileOptions} from '@/lib/repository/document-io/port/document-io.port';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';

const YAML_NAME_RE = /\.ya?ml$/i;

/** 工厂依赖：成员名 = 登记表条目名（spec §2.2），类型一律仓储端口。 */
export interface YamlDocumentManagerDeps {
    readonly documentIoRepo: DocumentIoPort;
    readonly fileIoRepo: FileIoPort;
}

/** 管理器契约（spec §3.2 行 yamlDocumentManager 的行类型）。 */
export interface YamlDocumentManager {
    /** 把 YAML 文本通过文档选择器保存到用户指定位置（详见工厂体同名方法）。 */
    exportWithDialog(yaml: string, fileName: string): Promise<'saved' | 'cancelled'>;
    /** 通过文档选择器挑选 YAML 文件并把内容交给 consume 回调（详见工厂体同名方法）。 */
    importWithDialog(consume: (yamlText: string) => Promise<Result<void, Error>>): Promise<Result<void, Error>>;
}

// nm-style: keep-bare: 工厂+类型族（同 agents.service.ts 先例）
export function createYamlDocumentManager(deps: YamlDocumentManagerDeps): YamlDocumentManager {
    return {
        /**
         * 把 YAML 文本通过文档选择器保存到用户指定位置。
         *
         * 内部先写入 CacheDir 的临时文件，再走 `saveDocuments` 弹出系统保存 UI；
         * 不管保存成功还是取消，都会在 finally 里清理临时文件，避免污染缓存。
         *
         * 命名与 desktop 的 `yaml-shared` 对齐（`xxxWithDialog`）：两端 UI 形态不同
         * （Electron dialog vs 文档选择器），但都是「弹系统 UI + 回调注入」的编排层。
         */
        async exportWithDialog(yaml, fileName) {
            return deps.documentIoRepo.exportBytes({
                fileName,
                mimeType: 'application/yaml',
                write: tmpPath => deps.fileIoRepo.blobFs().writeFile(tmpPath, yaml, 'utf8'),
            });
        },

        /**
         * 通过文档选择器挑选一个 YAML 文件，把内容读出来交给 `consume` 回调。
         *
         * 流程是：pick → 校验文件名 → keepLocalCopy 落到 caches 目录 →
         * 通过 blobUtil 读出 UTF-8 文本。decode/validate/persist 的逻辑
         * 全部由调用方在 `consume` 里完成，方便按各 schema 自己处理。
         *
         * 失败通道（与 desktop 对齐）：consume 的已知失败沿 `Result.err` 接力给
         * 调用方；pick/读文件的平台异常仍走 reject（调用方 catch 收口）。
         * ⚠️ 载荷是 `Error` 而非 `AppError`：core `Errors.normalizeYaml` 的字符串前缀
         * 分支产出普通 `Error`，`normalizeSmartSortImport` 还可能原样透传 `TdbcError`；
         * 强改成 AppError 会改掉 formatError 的 messageKey 分派与文案（见本轮 notes）。
         */
        async importWithDialog(consume) {
            const pickOptions: PickLocalFileOptions = {
                // Downloads / file managers often tag .yaml as octet-stream, not a YAML MIME.
                mimeTypes: [types.plainText, 'text/yaml', 'text/x-yaml', 'application/yaml', 'application/x-yaml', ...['yaml', 'yml'].flatMap(deps.documentIoRepo.knownTypesForExtension), 'application/octet-stream'],
                fallbackLocalFileName: 'yaml-import.yaml',
                // nm-style: keep-public — document-io 端口 PickLocalFileOptions 的槽位成员，消费方是端口实现；`=> void` 的 throw-only 槽位表达不了 Result 位
                assertFileName: name => {
                    if (name != null && YAML_NAME_RE.test(name)) {
                        return;
                    }
                    // nm-throw: keep — 本项目内部约定，非平台强制：document-io 端口 PickLocalFileOptions 的
                    // assertFileName 校验槽位（类型 `=> void`，见 lib/repository/document-io/port/document-io.port.ts）只认
                    // throw 表达校验失败；消费方 document-io.repository 裸调本槽位不 catch，异常沿
                    // pickAndReadText 的 reject 传给上层调用方（agents / smart-sort-rule 服务及其界面侧）catch 收口。
                    throw new AppError('INFRA_VALIDATION_FAILED', {detail: coreT({key: 'ui.vfs.select_yaml'})});
                },
                // nm-style: keep-public — 同 assertFileName：document-io 端口槽位成员，消费方是端口实现
                buildCopyError: copyError => new Error(copyError ?? coreT({key: 'ui.vfs.yaml_read_failed'})),
            };
            const yaml = await deps.documentIoRepo.pickAndReadText(pickOptions);
            if (yaml == null) {
                return Result.ok(undefined);
            }
            return consume(yaml);
        },
    };
}
