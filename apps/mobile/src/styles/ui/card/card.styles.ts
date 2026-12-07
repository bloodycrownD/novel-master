/**
 * 卡片基础样式单源（cr-fix-spec comp-rest/C-7）：
 * radius16 / padding16 / margin(5,12) / hairline 边 / 浅阴影 / elevation2。
 * 之前在 ElevatedCard / ProfileMenuItem / FormSectionCard 三处逐字复制；前两处已退役，现在只剩 FormSectionCard 在用。
 */
import {StyleSheet} from 'react-native-unistyles';

export const cardStyles = StyleSheet.create(theme => ({
    /** 卡片基础样式（无方向语义，纵向卡片如 FormSectionCard 用）。 */
    card: {
        marginHorizontal: 5,
        marginBottom: theme.spaceMd,
        padding: theme.spaceLg,
        borderRadius: theme.radiusLg,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: theme.shadowColor,
        shadowOffset: {width: 0, height: 1},
        shadowOpacity: 0.08,
        shadowRadius: 3,
        elevation: 2,
    },
    /** 卡片表面配色（背景 + hairline 边色）。 */
    cardSurface: {
        backgroundColor: theme.surfaceElevated,
        borderColor: theme.borderLight,
    },
}));
