"""S5 片自查：扫 18 个样式文件里剩余的数字字面量，人工核对哪些属不在档位的保留项。"""
import re
from pathlib import Path

ROOT = Path(r'D:/worktree/styles2/apps/mobile/src/styles/components')
FILES = [
    'agents/agent-editor/agent-editor-form.styles.ts',
    'agents/agent-editor/prompt-block-actions.styles.ts',
    'agents/agent-editor/prompt-section-head.styles.ts',
    'agents/agent-list.styles.ts',
    'agents/agent-picker-modal.styles.ts',
    'agents/expandable-prompt-input.styles.ts',
    'agents/prompt-macro-text-input.styles.ts',
    'appearance/seed-color-panel.styles.ts',
    'batch/batch-mode.styles.ts',
    'chrome/app-header.styles.ts',
    'cloud-sync/cloud-sync-progress-panel.styles.ts',
    'mcp/mcp-delete-confirm-dialog.styles.ts',
    'prompt/prompt-tool-group-card.styles.ts',
    'prompt/prompt-turn-card.styles.ts',
    'prompt/prompt-turn-leaf-card.styles.ts',
    'prompt/prompt-workplace-card.styles.ts',
    'skills/skill-picker.styles.ts',
    'updates/update-check-result-modal.styles.ts',
]
# 数值档位（tokens.ts）：间距 4/8/12/16/20/24、圆角 8/12/16、字号 11/12/13/14/15/16/18、行高 16/18/20
SPACING = {4, 8, 12, 16, 20, 24}
RADIUS = {8, 12, 16}
FONT = {11, 12, 13, 14, 15, 16, 18}
LINE = {16, 18, 20}
PROP_KIND = {
    'fontSize': 'font', 'lineHeight': 'line',
    'borderRadius': 'radius', 'borderTopLeftRadius': 'radius', 'borderTopRightRadius': 'radius',
}
SPACING_PROPS = {'padding', 'paddingHorizontal', 'paddingVertical', 'paddingTop', 'paddingBottom',
                 'margin', 'marginHorizontal', 'marginVertical', 'marginTop', 'marginBottom', 'gap'}

for rel in FILES:
    src = (ROOT / rel).read_text(encoding='utf8')
    leftovers = []
    for m in re.finditer(r'(\w+):\s*(-?\d+(?:\.\d+)?)\b', src):
        prop, val = m.group(1), float(m.group(2))
        kind = PROP_KIND.get(prop)
        if prop in SPACING_PROPS:
            ok = val in SPACING
        elif kind == 'radius':
            ok = val in RADIUS
        elif kind == 'font':
            ok = val in FONT
        elif kind == 'line':
            ok = val in LINE
        else:
            continue  # size/shadow 参数/opacity 等，本轮不动
        if ok:
            leftovers.append((prop, val, '!! 仍写档位数值（应换 token）'))
    if leftovers:
        print(f'{rel}:')
        for prop, val, note in leftovers:
            print(f'  {prop}: {val:g}  {note}')
print('scan done')
