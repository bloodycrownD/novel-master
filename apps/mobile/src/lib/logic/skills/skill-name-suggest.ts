/**
 * 技能目录名建议值生成（mobile 技能表单页「技能名称」行的建议值规则；名称行
 * 可编辑，用户没手改过才随展示名变化重填这条建议）。
 *
 * 展示名 → 身份 `name`（Agent Skills 规范窄字符集 `[a-z0-9-]{1,64}`，校验单源
 * 在 core `SkillName.validate`）：小写化、非 `[a-z0-9]` 的连续段折叠成单个
 * 连字符、去首尾连字符、截到 64 字符后再去尾连字符。纯中文等没有可保留字符的
 * 展示名生成空串，调用方按「留空待填」处理（占位符引导，不就地报错）。
 * core 没有这项能力（桌面端新建仍直接填目录名），mobile 专用。
 */

// nm-style: keep-public — 技能目录名生成是独立命名的域规则（窄字符集滑杆规则，见文件头说明），
// 带 12 例直接测试套件；内联进表单页会把命名规则藏进 useMemo、测试面只剩 UI 行为断言。
// nm-style: keep-bare — 单函数纯变换（§9.3 无状态单函数不分组），namespace 壳只会加一层转发
export function suggestSkillName(displayName: string): string {
    const slug = displayName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const trimmed = slug.replace(/^-+|-+$/g, '');
    return trimmed.slice(0, 64).replace(/-+$/g, '');
}
