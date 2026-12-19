/**
 * ProviderDetailScreen / ProvidersScreen（mobile）tab 化测试：T-T1 / T-T4。
 *
 * - T-T1：ProviderDetailScreen 顶部有页签（Tabs），两个 tab（服务商配置 + 模型管理）
 * - T-T4：ProvidersScreen 的行菜单（PopoverMenu）无「编辑」项
 *
 * 整屏组件依赖太重（runtime/navigation/modals），页签集合与默认值属于静态配置，用源码断言；
 * 行为覆盖（页签切换、单字段提交、拉取 / 新建入口）在 provider-detail-screen.test.tsx。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'fs';
import {join} from 'path';

const detailPath = join(__dirname, '../src/screens/providers/ProviderDetailScreen.tsx');
const listPath = join(__dirname, '../src/screens/providers/ProvidersScreen.tsx');
const detailSource = readFileSync(detailPath, 'utf8');
const listSource = readFileSync(listPath, 'utf8');

describe('ProviderDetailScreen (mobile) — T-T1', () => {
    it('顶部有页签行（统一悬浮组件 FloatingTabRow），两个 tab（服务商配置 + 模型管理）', () => {
        // 页签行经统一组件承载（Tabs 卡片档在其内部），悬浮钉在 SettingsPage.topOverlay。
        expect(detailSource).toMatch(/import \{FloatingTabRow\} from '@\/ui\/tabs\/FloatingTabRow'/);
        // i18n 迁移后锁 coreT descriptor 调用形态与键名（文案由 catalog 保证）。
        expect(detailSource).toMatch(/\{value: 'config', label: coreT\(\{key: "ui\.nav\.providers"\}\)\}/);
        expect(detailSource).toMatch(/\{value: 'models', label: coreT\(\{key: "ui\.nav\.model_management"\}\)\}/);
        // 页签项 testID：`provider-detail-tab-config` / `provider-detail-tab-models`
        expect(detailSource).toMatch(/testIDPrefix="provider-detail-tab"/);
        expect(detailSource).toMatch(/testID="provider-detail-tabs"/);
    });

    it('默认 tab 是「服务商配置」（create 后直接可编辑）', () => {
        expect(detailSource).toMatch(/useState<'config' \| 'models'>\('config'\)/);
    });

    it('服务商配置 tab 内嵌 ProviderConfigForm（每行确定即提交；请求头/自定义参数跳键值列表页）', () => {
        expect(detailSource).toMatch(/<ProviderConfigForm/);
        expect(detailSource).toMatch(/commit=\{commit\}/);
        expect(detailSource).not.toMatch(/ProviderFormMapper\.toEditPatch/);
        // 「请求头」「自定义参数」两行是独立列表页的入口（风格稿 provider-editors 屏 2/5）。
        expect(detailSource).toMatch(/navigation\.navigate\('ProviderHeaders', \{providerId\}\)/);
        expect(detailSource).toMatch(/navigation\.navigate\('ProviderBodyParams', \{providerId\}\)/);
    });

    it('模型管理 tab 保留模型列表（点击进 ModelSampling）与拉取 / 新建入口', () => {
        expect(detailSource).toMatch(/navigation\.navigate\('ModelSampling'/);
        expect(detailSource).toMatch(/ui\.provider\.add_model_remote/);
        expect(detailSource).toMatch(/setAddVisible\(true\)/);
    });

    it('删模型批量模式接入统一多选布局（BatchMode：顶栏全选 + 底部删除胶囊，allIds 走 savedModelId）', () => {
        expect(detailSource).toMatch(/<BatchMode/);
        expect(detailSource).toMatch(/allIds=\{rows\.map\(row => row\.savedModelId\)\}/);
        expect(detailSource).toMatch(/testIDPrefix="provider-detail-batch"/);
        expect(detailSource).toMatch(/top="stack-header"/);
        // 页面不再自己拼多选态顶栏（BatchHeaderActions 退役，操作全在底部胶囊）。
        expect(detailSource).not.toMatch(/BatchHeaderActions/);
    });

    it('ProviderEdit 路由已删除（无 import / navigate ProviderEdit）', () => {
        expect(detailSource).not.toMatch(/navigate\('ProviderEdit'/);
    });
});

describe('ProvidersScreen (mobile) — T-T4', () => {
    it('行菜单（PopoverMenu）两项：「重命名」在上、「删除」在下（删除仍带 danger）', () => {
        // 菜单 items 数组：重命名（edit 图标）在前，删除（trash）在后；没有别的编辑入口。
        const itemsMatch = listSource.match(/items=\{\[([\s\S]*?)\]\}/);
        expect(itemsMatch).toBeTruthy();
        expect(itemsMatch![1]).toMatch(/ui\.common\.rename/);
        expect(itemsMatch![1]).toMatch(/ui\.common\.delete/);
        expect(itemsMatch![1]).toMatch(/line: 'trash', danger: true/);
        expect(itemsMatch![1]).not.toMatch(/ui\.common\.edit/);
    });

    it('重命名走 TextInputDialog（预填名称）+ providerService.update 的 displayName 通道', () => {
        expect(listSource).toMatch(/testID="provider-rename-dialog"/);
        expect(listSource).toMatch(/initialValue=\{renameTarget\?\.name \?\? ''\}/);
        expect(listSource).toMatch(/update\(\{id: target\.id, displayName: name\.trim\(\)\}\)/);
    });

    it('handler 无 edit 分支、无 navigate ProviderEdit', () => {
        expect(listSource).not.toMatch(/if \(action === 'edit'\)/);
        expect(listSource).not.toMatch(/navigate\('ProviderEdit'/);
    });
});
