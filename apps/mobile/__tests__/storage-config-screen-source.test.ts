/**
 * StorageConfigScreen 迁到 ui/preference-row 后的源码契约：T-UIM1。
 *
 * 断言：条目顺序（存储空间卡 → 数据清理 → 导出数据库 → 导出日志 → 导入
 * 数据库）、存储空间卡体积展示、云端配置入口已移到「我的」页数据卡（本页
 * 不再读取云同步配置状态、不再跳 CloudSyncStorage）、数据清理的 dbBusy 守卫、
 * 二次确认弹窗、失败 toast（ToastMessage.toast('清理失败')）、finally 复位
 * dbBusy、云同步区已迁出本页（不再直接出现同步状态卡与拉取/推送菜单项）。
 * 与 provider-detail-tabs.test.ts 同款源码断言手法：整屏依赖 runtime /
 * navigation / Toast 上下文，TestRenderer 行为化需逐层 mock，代价远超收益；
 * 交互行为由服务层 T-DMM 系列承担，此处钉住接线。
 *
 * 「存量数据迁移」卡片相关契约（cr-21 / ic-23 / T-VP22）已随第七轮退役
 * 整批移除（v1.5.41 同批）。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'fs';
import {join} from 'path';

const source = readFileSync(
    join(__dirname, '../src/screens/storage/StorageConfigScreen.tsx'),
    'utf8',
);

describe('StorageConfigScreen 分区结构 — T-UIM1', () => {
    it('条目顺序：存储空间卡 → 数据清理 → 导出数据库 → 导出日志 → 导入数据库', () => {
        // 顺序锚点：PreferenceMetricCard 的 title → 四个 PreferenceRow 的 title（i18n 后锚 coreT 形态+键名，文案由 catalog 保证）
        const storageIdx = source.indexOf('title={coreT({key: "ui.storage.space_section"})}');
        const cleanupIdx = source.indexOf('title={coreT({key: "ui.storage.cleanup_section"})}');
        const exportIdx = source.indexOf('title={coreT({key: "ui.storage.export_db"})}');
        const exportLogsIdx = source.indexOf('title={coreT({key: "ui.storage.export_logs"})}');
        const importIdx = source.indexOf('title={coreT({key: "ui.storage.import_db"})}');
        expect(storageIdx).toBeGreaterThanOrEqual(0);
        expect(cleanupIdx).toBeGreaterThan(storageIdx);
        expect(exportIdx).toBeGreaterThan(cleanupIdx);
        expect(exportLogsIdx).toBeGreaterThan(exportIdx);
        expect(importIdx).toBeGreaterThan(exportLogsIdx);
        // 整页由 SettingsPage + 偏好行拼成，不再有旧的滚动容器与菜单行组件。
        expect(source).toMatch(/<SettingsPage testID="storage-config">/);
        expect(source).toMatch(/<PreferenceMetricCard[\s\S]*?title=\{coreT\(\{key: "ui\.storage\.space_section"\}\)\}/);
        expect(source).not.toMatch(/ListSectionTitle/);
        expect(source).not.toMatch(/ProfileMenuItem|ProfileStatusCard/);
    });

    it('PreferenceMetricCard 展示库体积与可回收量（进入页面拉取统计）', () => {
        // 登记表时代：空参 get 改具名取件（守卫规则十一②），断言正则同步（意图不变：仍钉服务层通道）。
        expect(source).toMatch(/Container\.get\('storage'\)\.maintenance\.getStats\(\)/);
        expect(source).toMatch(/label: coreT\(\{key: "ui\.storage\.db_size"\}\)/);
        expect(source).toMatch(/label: coreT\(\{key: "ui\.storage\.reclaimable"\}\)/);
        expect(source).toMatch(/useFocusEffect\(refreshStorageOnFocus\)/);
    });

    it('云端配置入口已移到「我的」页数据卡：本页不再有该行、不读云同步配置状态、不跳 CloudSyncStorage', () => {
        expect(source).not.toMatch(/ui\.storage\.cloud_entry/);
        expect(source).not.toMatch(/cloudSync\.config\.getLocalStatus/);
        expect(source).not.toMatch(/navigation\.navigate\('CloudSyncStorage'\)/);
    });

    it('云同步区已迁出本页：无同步状态卡、无拉取/推送菜单项', () => {
        expect(source).not.toMatch(/title="云同步"/);
        expect(source).not.toMatch(/title="同步状态"/);
        expect(source).not.toMatch(/从云端拉取/);
        expect(source).not.toMatch(/推送到云端/);
        // 全量同步状态（含 S3 网络往返）已整体迁出，本页不得再引用
        expect(source).not.toMatch(/getCloudSyncStatusView|getStatusView/);
    });
});

describe('StorageConfigScreen 只经服务层出去 — T-UIM1', () => {
    it('页面不出现 runtime 变量、useRuntime 与旧 services 路径', () => {
        expect(source).not.toMatch(/\bruntime\.|const runtime\b|useRuntime/);
        expect(source).not.toMatch(/services\//);
        expect(source).toMatch(/Container\.get\('storage'\)\.backup\.(exportViaPicker\(\)|importViaPicker\(retry\))/);
        expect(source).toMatch(/Container\.get\('storage'\)\.logExport\.export\(\)/);
        expect(source).toMatch(/Container\.get\('storage'\)\.cancelBackup\(\)/);
    });

    it('dbBusy 守卫：数据清理 onPress 内 dbBusy 时直接返回', () => {
        expect(source).toMatch(/if \(dbBusy\) \{\s*return;\s*\}/);
    });

    it('确认弹窗二次确认存在（标题「数据清理」）', () => {
        expect(source).toMatch(/AppConfirm\.confirm\(\{title: coreT\(\{key: "ui\.storage\.cleanup_section"\}\)/);
    });

    it("失败 toast 走 ToastMessage.toast('清理失败', err)", () => {
        expect(source).toMatch(/ToastMessage\.toast\(coreT\(\{key: "ui\.common\.cleanup_failed"\}\), err\)/);
    });

    it('finally 中复位 dbBusy（失败也复位）', () => {
        expect(source).toMatch(/\.finally\(\(\) => setDbBusy\(false\)\)/);
    });

    it('确认后经存储服务执行数据清理，成功 toast 含前后体积对比', () => {
        expect(source).toMatch(/Container\.get\('storage'\)\.maintenance\.run\(\)/);
        expect(source).toMatch(/coreT\(\{key: "ui\.storage\.cleanup_done", params: \{before, after\}\}\)/);
    });

    it('备份导出 / 导入在途的取消行是 PreferenceDangerRow（line="x"），只在 backupBusy 且未在取消时渲染', () => {
        expect(source).toMatch(/backupBusy != null && !backupCancelling \? \(\s*<PreferenceDangerRow testID="storage-cancel-backup"[\s\S]*?icon="x"[\s\S]*?onPress=\{handleCancelBackup\}/);
    });
});
