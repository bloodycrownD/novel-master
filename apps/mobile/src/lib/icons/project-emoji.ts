/**
 * 项目图标精选 emoji 清单：每项带英文名与中文搜索词（搜索匹配用），按类别分组（分组
 * 标题暂不上界面，数据先分组，将来加分组标题只改这份清单）。char 全部是单个 emoji，
 * 至多带一个变体选择符 U+FE0F；写入 KKV 的字符读取时经 exists 校验，不在清单内按没
 * 有图标算。
 *
 * @module icons/project-emoji
 */

/** 单个 emoji 与它的搜索名：name 英文全小写；zh 是中文搜索词数组（第一个词是主中文名，供朗读）。 */
export type ProjectEmojiItem = {readonly char: string; readonly name: string; readonly zh: readonly string[]};

/** 类别：label 暂不上界面，只用于数据分组。 */
export type ProjectEmojiGroup = {readonly label: string; readonly emojis: readonly ProjectEmojiItem[]};

/** 扁平视图的一行：网格数据源直接消费。 */
export type ProjectEmojiEntry = ProjectEmojiItem & {readonly group: string};

const GROUPS: readonly ProjectEmojiGroup[] = [
    {
        label: '文件与办公',
        emojis: [
            {char: '📁', name: 'folder', zh: ['文件夹', '目录']},
            {char: '📂', name: 'open folder', zh: ['打开的文件夹', '打开文件夹', '目录']},
            {char: '📦', name: 'package', zh: ['包裹', '包装盒', '箱子', '快递']},
            {char: '📄', name: 'page', zh: ['文件', '页面', '文档']},
            {char: '📃', name: 'page with curl', zh: ['文件', '卷角文件', '文档']},
            {char: '📑', name: 'bookmark tabs', zh: ['标签页', '书签', '标签']},
            {char: '📊', name: 'bar chart', zh: ['柱状图', '图表', '统计']},
            {char: '📈', name: 'chart increasing', zh: ['上涨', '增长', '趋势图', '图表']},
            {char: '📋', name: 'clipboard', zh: ['剪贴板', '粘贴板', '写字板']},
            {char: '📌', name: 'pushpin', zh: ['图钉', '标记', '固定']},
            {char: '📍', name: 'round pushpin', zh: ['定位', '位置', '图钉']},
            {char: '🏷️', name: 'label', zh: ['标签', '牌子', '价签']},
            {char: '✂️', name: 'scissors', zh: ['剪刀', '剪切', '裁剪']},
            {char: '📎', name: 'paperclip', zh: ['回形针', '曲别针', '附件']},
            {char: '🔖', name: 'bookmark', zh: ['书签', '收藏', '标记']},
            {char: '🔗', name: 'link', zh: ['链接', '连接', '链条']},
            {char: '✉️', name: 'envelope', zh: ['信封', '邮件', '信件']},
            {char: '💼', name: 'briefcase', zh: ['公文包', '手提包', '商务']},
        ],
    },
    {
        label: '书写与阅读',
        emojis: [
            {char: '📚', name: 'books', zh: ['书', '书本', '书堆', '阅读']},
            {char: '📖', name: 'open book', zh: ['翻开的书', '书本', '阅读']},
            {char: '📕', name: 'closed book', zh: ['书', '合上的书']},
            {char: '📗', name: 'green book', zh: ['书', '绿皮书']},
            {char: '📘', name: 'blue book', zh: ['书', '蓝皮书']},
            {char: '📙', name: 'orange book', zh: ['书', '橙皮书']},
            {char: '📓', name: 'notebook', zh: ['笔记本', '记事本']},
            {char: '📝', name: 'memo', zh: ['备忘录', '笔记', '记录']},
            {char: '✏️', name: 'pencil', zh: ['铅笔', '写字', '编辑']},
            {char: '🖊️', name: 'pen', zh: ['钢笔', '笔', '签字笔']},
            {char: '🖍️', name: 'crayon', zh: ['蜡笔', '彩笔']},
            {char: '🔍', name: 'magnifying glass', zh: ['放大镜', '搜索', '查找']},
            {char: '🔎', name: 'magnifying glass tilted right', zh: ['放大镜', '搜索', '查找']},
            {char: '🎓', name: 'graduation cap', zh: ['毕业', '学士帽', '学位帽']},
            {char: '💡', name: 'light bulb', zh: ['灯泡', '想法', '点子', '灵感']},
            {char: '📐', name: 'triangular ruler', zh: ['三角尺', '三角板', '尺子']},
            {char: '📏', name: 'straight ruler', zh: ['直尺', '尺子', '测量']},
        ],
    },
    {
        label: '创意与设计',
        emojis: [
            {char: '🎨', name: 'artist palette', zh: ['调色板', '绘画', '画画', '美术']},
            {char: '🖌️', name: 'paintbrush', zh: ['画笔', '刷子', '涂色', '绘画']},
            {char: '🎭', name: 'performing arts', zh: ['戏剧', '话剧', '面具', '表演']},
            {char: '🎪', name: 'circus tent', zh: ['马戏团', '帐篷', '杂技']},
            {char: '🎬', name: 'clapper board', zh: ['场记板', '电影', '拍摄']},
            {char: '📷', name: 'camera', zh: ['相机', '照相机', '拍照', '摄影']},
            {char: '📸', name: 'camera with flash', zh: ['拍照', '闪光灯', '照相机']},
            {char: '✨', name: 'sparkles', zh: ['星星', '闪光', '亮晶晶']},
            {char: '⭐', name: 'star', zh: ['星星', '星标', '收藏']},
            {char: '🌟', name: 'glowing star', zh: ['发光的星星', '星星', '闪亮']},
            {char: '💫', name: 'dizzy', zh: ['晕', '眩晕', '眼花']},
            {char: '🌈', name: 'rainbow', zh: ['彩虹', '七彩']},
            {char: '🎤', name: 'microphone', zh: ['麦克风', '话筒', '唱歌', '录音']},
            {char: '🎧', name: 'headphone', zh: ['耳机', '听歌', '音乐']},
        ],
    },
    {
        label: '科技与工具',
        emojis: [
            {char: '💻', name: 'laptop', zh: ['笔记本电脑', '电脑', '笔记本']},
            {char: '🖥️', name: 'desktop computer', zh: ['台式电脑', '电脑', '显示器']},
            {char: '⌨️', name: 'keyboard', zh: ['键盘', '打字']},
            {char: '🖱️', name: 'computer mouse', zh: ['鼠标', '点击']},
            {char: '📱', name: 'mobile phone', zh: ['手机', '电话']},
            {char: '🔋', name: 'battery', zh: ['电池', '电量', '充电']},
            {char: '🔌', name: 'electric plug', zh: ['插头', '插座', '电源', '充电']},
            {char: '💾', name: 'floppy disk', zh: ['软盘', '保存', '存储']},
            {char: '🔧', name: 'wrench', zh: ['扳手', '修理', '工具', '维修']},
            {char: '🔨', name: 'hammer', zh: ['锤子', '锤', '敲打', '工具']},
            {char: '🔩', name: 'nut and bolt', zh: ['螺丝', '螺母', '螺栓']},
            {char: '⚙️', name: 'gear', zh: ['齿轮', '设置', '机械']},
            {char: '🛠️', name: 'hammer and wrench', zh: ['工具', '修理', '维修']},
            {char: '🔭', name: 'telescope', zh: ['望远镜', '天文', '观星']},
            {char: '🔒', name: 'locked', zh: ['锁', '上锁', '锁定', '安全']},
            {char: '🔓', name: 'unlocked', zh: ['解锁', '开锁']},
            {char: '🔑', name: 'key', zh: ['钥匙', '密钥']},
            {char: '🤖', name: 'robot', zh: ['机器人', '人工智能', 'AI']},
        ],
    },
    {
        label: '音乐与影视',
        emojis: [
            {char: '🎵', name: 'musical note', zh: ['音符', '音乐', '歌曲']},
            {char: '🎶', name: 'musical notes', zh: ['音符', '音乐', '旋律']},
            {char: '🎸', name: 'guitar', zh: ['吉他', '乐器']},
            {char: '🎻', name: 'violin', zh: ['小提琴', '提琴', '乐器']},
            {char: '🥁', name: 'drum', zh: ['鼓', '架子鼓', '敲鼓', '乐器']},
            {char: '🎹', name: 'piano', zh: ['钢琴', '乐器']},
            {char: '🎺', name: 'trumpet', zh: ['小号', '喇叭', '乐器']},
            {char: '🎷', name: 'saxophone', zh: ['萨克斯', '乐器']},
            {char: '🎥', name: 'movie camera', zh: ['摄影机', '摄像机', '电影', '录像']},
        ],
    },
    {
        label: '游戏与运动',
        emojis: [
            {char: '🎮', name: 'video game', zh: ['游戏', '手柄', '电玩']},
            {char: '🕹️', name: 'joystick', zh: ['摇杆', '游戏', '街机']},
            {char: '🎲', name: 'game die', zh: ['骰子', '色子', '掷骰子']},
            {char: '🧩', name: 'puzzle piece', zh: ['拼图', '谜题', '插件']},
            {char: '🎯', name: 'direct hit', zh: ['靶心', '目标', '正中靶心', '命中']},
            {char: '🎳', name: 'bowling', zh: ['保龄球', '打球']},
            {char: '🎴', name: 'flower playing cards', zh: ['花牌', '纸牌', '扑克']},
            {char: '⚽', name: 'soccer ball', zh: ['足球', '踢球']},
            {char: '🏀', name: 'basketball', zh: ['篮球', '打球']},
            {char: '🎾', name: 'tennis ball', zh: ['网球', '打球']},
            {char: '🏐', name: 'volleyball', zh: ['排球', '打球']},
            {char: '🏆', name: 'trophy', zh: ['奖杯', '冠军', '胜利', '获奖']},
            {char: '🥇', name: '1st place medal', zh: ['金牌', '第一', '奖牌', '冠军']},
        ],
    },
    {
        label: '动物',
        emojis: [
            {char: '🐱', name: 'cat face', zh: ['猫', '猫咪', '小猫']},
            {char: '🐶', name: 'dog face', zh: ['狗', '小狗', '汪汪']},
            {char: '🦊', name: 'fox', zh: ['狐狸', '狐']},
            {char: '🐻', name: 'bear', zh: ['熊', '小熊']},
            {char: '🐼', name: 'panda', zh: ['熊猫', '胖达']},
            {char: '🐯', name: 'tiger face', zh: ['老虎', '老虎头']},
            {char: '🦁', name: 'lion', zh: ['狮子', '狮']},
            {char: '🐷', name: 'pig face', zh: ['猪', '小猪', '猪头']},
            {char: '🐸', name: 'frog', zh: ['青蛙', '蛙']},
            {char: '🐰', name: 'rabbit face', zh: ['兔子', '兔', '小白兔']},
            {char: '🦉', name: 'owl', zh: ['猫头鹰', '夜猫子']},
            {char: '🦋', name: 'butterfly', zh: ['蝴蝶', '蝶']},
            {char: '🐝', name: 'honeybee', zh: ['蜜蜂', '采蜜']},
            {char: '🐢', name: 'turtle', zh: ['乌龟', '海龟']},
            {char: '🐙', name: 'octopus', zh: ['章鱼', '八爪鱼']},
            {char: '🐠', name: 'tropical fish', zh: ['热带鱼', '鱼', '小鱼']},
            {char: '🐬', name: 'dolphin', zh: ['海豚']},
            {char: '🦄', name: 'unicorn', zh: ['独角兽']},
            {char: '🐉', name: 'dragon', zh: ['龙', '中国龙', '龙年']},
        ],
    },
    {
        label: '食物与饮品',
        emojis: [
            {char: '🍎', name: 'apple', zh: ['苹果', '水果']},
            {char: '🍉', name: 'watermelon', zh: ['西瓜', '水果']},
            {char: '🍇', name: 'grapes', zh: ['葡萄', '水果']},
            {char: '🍓', name: 'strawberry', zh: ['草莓', '水果']},
            {char: '🍒', name: 'cherries', zh: ['樱桃', '车厘子', '水果']},
            {char: '🍑', name: 'peach', zh: ['桃子', '水蜜桃', '水果']},
            {char: '🍍', name: 'pineapple', zh: ['菠萝', '凤梨', '水果']},
            {char: '🍅', name: 'tomato', zh: ['番茄', '西红柿']},
            {char: '🌽', name: 'ear of corn', zh: ['玉米', '苞米']},
            {char: '🍞', name: 'bread', zh: ['面包', '吐司']},
            {char: '🧀', name: 'cheese wedge', zh: ['奶酪', '芝士', '干酪']},
            {char: '🍔', name: 'hamburger', zh: ['汉堡', '汉堡包', '快餐']},
            {char: '🍕', name: 'pizza', zh: ['披萨', '比萨']},
            {char: '🍜', name: 'steaming bowl', zh: ['面条', '拉面', '汤面']},
            {char: '🍣', name: 'sushi', zh: ['寿司', '日本料理']},
            {char: '🍦', name: 'soft ice cream', zh: ['冰淇淋', '甜筒', '冰激凌']},
            {char: '🎂', name: 'birthday cake', zh: ['蛋糕', '生日', '生日蛋糕']},
            {char: '🍫', name: 'chocolate bar', zh: ['巧克力', '糖果']},
            {char: '🍪', name: 'cookie', zh: ['饼干', '曲奇', '小甜饼']},
            {char: '🍩', name: 'doughnut', zh: ['甜甜圈', '面包圈']},
            {char: '☕', name: 'hot beverage', zh: ['咖啡', '茶', '热饮', '喝茶']},
        ],
    },
    {
        label: '自然与天气',
        emojis: [
            {char: '🌱', name: 'seedling', zh: ['幼苗', '发芽', '植物', '生长']},
            {char: '🌿', name: 'herb', zh: ['香草', '叶子', '植物', '绿叶']},
            {char: '🍀', name: 'four leaf clover', zh: ['四叶草', '幸运草', '幸运']},
            {char: '🍁', name: 'maple leaf', zh: ['枫叶', '红叶', '秋天']},
            {char: '🍂', name: 'fallen leaf', zh: ['落叶', '秋天', '秋叶']},
            {char: '🌸', name: 'cherry blossom', zh: ['樱花', '花', '春天']},
            {char: '🌻', name: 'sunflower', zh: ['向日葵', '葵花', '花']},
            {char: '🌹', name: 'rose', zh: ['玫瑰', '花', '爱情']},
            {char: '🌵', name: 'cactus', zh: ['仙人掌', '仙人球', '多肉']},
            {char: '🌴', name: 'palm tree', zh: ['椰子树', '棕榈树', '海滩', '度假']},
            {char: '🌲', name: 'evergreen tree', zh: ['树', '松树', '森林']},
            {char: '🍄', name: 'mushroom', zh: ['蘑菇', '香菇']},
            {char: '🌍', name: 'globe showing europe-africa', zh: ['地球', '世界', '全球']},
            {char: '🌊', name: 'water wave', zh: ['海浪', '波浪', '大海', '水']},
            {char: '🔥', name: 'fire', zh: ['火', '火焰', '燃烧', '热门']},
            {char: '☀️', name: 'sun', zh: ['太阳', '晴天', '阳光']},
            {char: '🌙', name: 'crescent moon', zh: ['月亮', '月牙', '夜晚']},
            {char: '⚡', name: 'high voltage', zh: ['闪电', '电', '雷电']},
            {char: '💧', name: 'droplet', zh: ['水滴', '水', '一滴水']},
        ],
    },
    {
        label: '旅行与地点',
        emojis: [
            {char: '🏠', name: 'house', zh: ['房子', '家', '房屋', '主页']},
            {char: '🏢', name: 'office building', zh: ['办公楼', '写字楼', '大楼', '公司']},
            {char: '🏰', name: 'castle', zh: ['城堡', '宫殿']},
            {char: '🎡', name: 'ferris wheel', zh: ['摩天轮', '游乐园', '游乐场']},
            {char: '⛰️', name: 'mountain', zh: ['山', '山峰', '爬山']},
            {char: '🗻', name: 'mount fuji', zh: ['富士山', '山', '日本']},
            {char: '🗺️', name: 'world map', zh: ['地图', '世界地图', '旅行']},
            {char: '🧭', name: 'compass', zh: ['指南针', '罗盘', '方向']},
            {char: '✈️', name: 'airplane', zh: ['飞机', '航班', '旅行', '起飞']},
            {char: '🚗', name: 'automobile', zh: ['汽车', '车', '开车']},
            {char: '🚲', name: 'bicycle', zh: ['自行车', '单车', '骑车']},
            {char: '⛵', name: 'sailboat', zh: ['帆船', '船', '航行']},
            {char: '⚓', name: 'anchor', zh: ['锚', '船锚']},
            {char: '🚀', name: 'rocket', zh: ['火箭', '发射', '启动']},
            {char: '🚂', name: 'locomotive', zh: ['火车', '蒸汽火车', '列车']},
        ],
    },
    {
        label: '符号与标记',
        emojis: [
            {char: '✅', name: 'check mark button', zh: ['勾', '对勾', '完成', '通过']},
            {char: '☑️', name: 'check box button', zh: ['复选框', '勾选', '选中', '对勾']},
            {char: '❌', name: 'cross mark', zh: ['叉', '错误', '关闭', '取消']},
            {char: '⚠️', name: 'warning', zh: ['警告', '注意', '提醒', '危险']},
            {char: '🚫', name: 'prohibited', zh: ['禁止', '拒绝', '不允许']},
            {char: '♻️', name: 'recycling symbol', zh: ['回收', '循环', '环保']},
            {char: '💯', name: 'hundred points', zh: ['满分', '一百分', '100分', '完美']},
            {char: '🔴', name: 'red circle', zh: ['红点', '红色', '圆点', '红灯']},
            {char: '🔵', name: 'blue circle', zh: ['蓝点', '蓝色', '圆点']},
            {char: '💠', name: 'diamond with a dot', zh: ['菱形', '钻石', '装饰']},
            {char: '🔔', name: 'bell', zh: ['铃铛', '通知', '提醒', '响铃']},
            {char: '⏰', name: 'alarm clock', zh: ['闹钟', '闹铃', '起床']},
            {char: '💬', name: 'speech balloon', zh: ['对话框', '评论', '聊天', '气泡']},
            {char: '💭', name: 'thought balloon', zh: ['想法', '思考', '气泡']},
            {char: '❤️', name: 'red heart', zh: ['红心', '爱心', '喜欢', '心']},
            {char: '💚', name: 'green heart', zh: ['绿心', '爱心', '心']},
            {char: '💙', name: 'blue heart', zh: ['蓝心', '爱心', '心']},
            {char: '💜', name: 'purple heart', zh: ['紫心', '爱心', '心']},
            {char: '💔', name: 'broken heart', zh: ['心碎', '伤心', '分手']},
            {char: '💥', name: 'collision', zh: ['爆炸', '碰撞', '炸裂']},
        ],
    },
];

const FLAT: readonly ProjectEmojiEntry[] = GROUPS.flatMap(group =>
    group.emojis.map(item => ({char: item.char, name: item.name, zh: item.zh, group: group.label})),
);
const CHARS = new Set(FLAT.map(item => item.char));

// nm-style: keep-public — 清单与它的两个派生视图（扁平数据、存在性校验）是模块级能力，
// 仓储读校验与选择面板共用这一份，不各处各引。
/** 项目图标 emoji 精选清单的唯一读口。 */
export namespace ProjectEmojiCatalog {
    /** 按类别分组的数据（分组标题将来上界面时直接用）。 */
    export const groups = GROUPS;
    /** 扁平视图：选择面板网格的数据源，顺序稳定。 */
    export const flat = FLAT;
    /** 字符在精选清单内；不在的存储值视为没有图标（字体/系统更新坏值时静默回退）。 */
    export function exists(char: string): boolean {
        return CHARS.has(char);
    }
}
