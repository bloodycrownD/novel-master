/**
 * 项目图标精选 emoji 清单：每项带英文名（搜索匹配用），按类别分组（分组标题暂不上
 * 界面，数据先分组，将来加分组标题只改这份清单）。char 全部是单个 emoji，至多带一个
 * 变体选择符 U+FE0F；写入 KKV 的字符读取时经 exists 校验，不在清单内按没有图标算。
 *
 * @module icons/project-emoji
 */

/** 单个 emoji 与它的英文名（搜索匹配用，全小写）。 */
export type ProjectEmojiItem = {readonly char: string; readonly name: string};

/** 类别：label 暂不上界面，只用于数据分组。 */
export type ProjectEmojiGroup = {readonly label: string; readonly emojis: readonly ProjectEmojiItem[]};

/** 扁平视图的一行：网格数据源直接消费。 */
export type ProjectEmojiEntry = ProjectEmojiItem & {readonly group: string};

const GROUPS: readonly ProjectEmojiGroup[] = [
    {
        label: '文件与办公',
        emojis: [
            {char: '📁', name: 'folder'},
            {char: '📂', name: 'open folder'},
            {char: '📦', name: 'package'},
            {char: '📄', name: 'page'},
            {char: '📃', name: 'page with curl'},
            {char: '📑', name: 'bookmark tabs'},
            {char: '📊', name: 'bar chart'},
            {char: '📈', name: 'chart increasing'},
            {char: '📋', name: 'clipboard'},
            {char: '📌', name: 'pushpin'},
            {char: '📍', name: 'round pushpin'},
            {char: '🏷️', name: 'label'},
            {char: '✂️', name: 'scissors'},
            {char: '📎', name: 'paperclip'},
            {char: '🔖', name: 'bookmark'},
            {char: '🔗', name: 'link'},
            {char: '✉️', name: 'envelope'},
            {char: '💼', name: 'briefcase'},
        ],
    },
    {
        label: '书写与阅读',
        emojis: [
            {char: '📚', name: 'books'},
            {char: '📖', name: 'open book'},
            {char: '📕', name: 'closed book'},
            {char: '📗', name: 'green book'},
            {char: '📘', name: 'blue book'},
            {char: '📙', name: 'orange book'},
            {char: '📓', name: 'notebook'},
            {char: '📝', name: 'memo'},
            {char: '✏️', name: 'pencil'},
            {char: '🖊️', name: 'pen'},
            {char: '🖍️', name: 'crayon'},
            {char: '🔍', name: 'magnifying glass'},
            {char: '🔎', name: 'magnifying glass tilted right'},
            {char: '🎓', name: 'graduation cap'},
            {char: '💡', name: 'light bulb'},
            {char: '📐', name: 'triangular ruler'},
            {char: '📏', name: 'straight ruler'},
        ],
    },
    {
        label: '创意与设计',
        emojis: [
            {char: '🎨', name: 'artist palette'},
            {char: '🖌️', name: 'paintbrush'},
            {char: '🎭', name: 'performing arts'},
            {char: '🎪', name: 'circus tent'},
            {char: '🎬', name: 'clapper board'},
            {char: '📷', name: 'camera'},
            {char: '📸', name: 'camera with flash'},
            {char: '✨', name: 'sparkles'},
            {char: '⭐', name: 'star'},
            {char: '🌟', name: 'glowing star'},
            {char: '💫', name: 'dizzy'},
            {char: '🌈', name: 'rainbow'},
            {char: '🎤', name: 'microphone'},
            {char: '🎧', name: 'headphone'},
        ],
    },
    {
        label: '科技与工具',
        emojis: [
            {char: '💻', name: 'laptop'},
            {char: '🖥️', name: 'desktop computer'},
            {char: '⌨️', name: 'keyboard'},
            {char: '🖱️', name: 'computer mouse'},
            {char: '📱', name: 'mobile phone'},
            {char: '🔋', name: 'battery'},
            {char: '🔌', name: 'electric plug'},
            {char: '💾', name: 'floppy disk'},
            {char: '🔧', name: 'wrench'},
            {char: '🔨', name: 'hammer'},
            {char: '🔩', name: 'nut and bolt'},
            {char: '⚙️', name: 'gear'},
            {char: '🛠️', name: 'hammer and wrench'},
            {char: '🔭', name: 'telescope'},
            {char: '🔒', name: 'locked'},
            {char: '🔓', name: 'unlocked'},
            {char: '🔑', name: 'key'},
            {char: '🤖', name: 'robot'},
        ],
    },
    {
        label: '音乐与影视',
        emojis: [
            {char: '🎵', name: 'musical note'},
            {char: '🎶', name: 'musical notes'},
            {char: '🎸', name: 'guitar'},
            {char: '🎻', name: 'violin'},
            {char: '🥁', name: 'drum'},
            {char: '🎹', name: 'piano'},
            {char: '🎺', name: 'trumpet'},
            {char: '🎷', name: 'saxophone'},
            {char: '🎥', name: 'movie camera'},
        ],
    },
    {
        label: '游戏与运动',
        emojis: [
            {char: '🎮', name: 'video game'},
            {char: '🕹️', name: 'joystick'},
            {char: '🎲', name: 'game die'},
            {char: '🧩', name: 'puzzle piece'},
            {char: '🎯', name: 'direct hit'},
            {char: '🎳', name: 'bowling'},
            {char: '🎴', name: 'flower playing cards'},
            {char: '⚽', name: 'soccer ball'},
            {char: '🏀', name: 'basketball'},
            {char: '🎾', name: 'tennis ball'},
            {char: '🏐', name: 'volleyball'},
            {char: '🏆', name: 'trophy'},
            {char: '🥇', name: '1st place medal'},
        ],
    },
    {
        label: '动物',
        emojis: [
            {char: '🐱', name: 'cat face'},
            {char: '🐶', name: 'dog face'},
            {char: '🦊', name: 'fox'},
            {char: '🐻', name: 'bear'},
            {char: '🐼', name: 'panda'},
            {char: '🐯', name: 'tiger face'},
            {char: '🦁', name: 'lion'},
            {char: '🐷', name: 'pig face'},
            {char: '🐸', name: 'frog'},
            {char: '🐰', name: 'rabbit face'},
            {char: '🦉', name: 'owl'},
            {char: '🦋', name: 'butterfly'},
            {char: '🐝', name: 'honeybee'},
            {char: '🐢', name: 'turtle'},
            {char: '🐙', name: 'octopus'},
            {char: '🐠', name: 'tropical fish'},
            {char: '🐬', name: 'dolphin'},
            {char: '🦄', name: 'unicorn'},
            {char: '🐉', name: 'dragon'},
        ],
    },
    {
        label: '食物与饮品',
        emojis: [
            {char: '🍎', name: 'apple'},
            {char: '🍉', name: 'watermelon'},
            {char: '🍇', name: 'grapes'},
            {char: '🍓', name: 'strawberry'},
            {char: '🍒', name: 'cherries'},
            {char: '🍑', name: 'peach'},
            {char: '🍍', name: 'pineapple'},
            {char: '🍅', name: 'tomato'},
            {char: '🌽', name: 'ear of corn'},
            {char: '🍞', name: 'bread'},
            {char: '🧀', name: 'cheese wedge'},
            {char: '🍔', name: 'hamburger'},
            {char: '🍕', name: 'pizza'},
            {char: '🍜', name: 'steaming bowl'},
            {char: '🍣', name: 'sushi'},
            {char: '🍦', name: 'soft ice cream'},
            {char: '🎂', name: 'birthday cake'},
            {char: '🍫', name: 'chocolate bar'},
            {char: '🍪', name: 'cookie'},
            {char: '🍩', name: 'doughnut'},
            {char: '☕', name: 'hot beverage'},
        ],
    },
    {
        label: '自然与天气',
        emojis: [
            {char: '🌱', name: 'seedling'},
            {char: '🌿', name: 'herb'},
            {char: '🍀', name: 'four leaf clover'},
            {char: '🍁', name: 'maple leaf'},
            {char: '🍂', name: 'fallen leaf'},
            {char: '🌸', name: 'cherry blossom'},
            {char: '🌻', name: 'sunflower'},
            {char: '🌹', name: 'rose'},
            {char: '🌵', name: 'cactus'},
            {char: '🌴', name: 'palm tree'},
            {char: '🌲', name: 'evergreen tree'},
            {char: '🍄', name: 'mushroom'},
            {char: '🌍', name: 'globe showing europe-africa'},
            {char: '🌊', name: 'water wave'},
            {char: '🔥', name: 'fire'},
            {char: '☀️', name: 'sun'},
            {char: '🌙', name: 'crescent moon'},
            {char: '⚡', name: 'high voltage'},
            {char: '💧', name: 'droplet'},
        ],
    },
    {
        label: '旅行与地点',
        emojis: [
            {char: '🏠', name: 'house'},
            {char: '🏢', name: 'office building'},
            {char: '🏰', name: 'castle'},
            {char: '🎡', name: 'ferris wheel'},
            {char: '⛰️', name: 'mountain'},
            {char: '🗻', name: 'mount fuji'},
            {char: '🗺️', name: 'world map'},
            {char: '🧭', name: 'compass'},
            {char: '✈️', name: 'airplane'},
            {char: '🚗', name: 'automobile'},
            {char: '🚲', name: 'bicycle'},
            {char: '⛵', name: 'sailboat'},
            {char: '⚓', name: 'anchor'},
            {char: '🚀', name: 'rocket'},
            {char: '🚂', name: 'locomotive'},
        ],
    },
    {
        label: '符号与标记',
        emojis: [
            {char: '✅', name: 'check mark button'},
            {char: '☑️', name: 'check box button'},
            {char: '❌', name: 'cross mark'},
            {char: '⚠️', name: 'warning'},
            {char: '🚫', name: 'prohibited'},
            {char: '♻️', name: 'recycling symbol'},
            {char: '💯', name: 'hundred points'},
            {char: '🔴', name: 'red circle'},
            {char: '🔵', name: 'blue circle'},
            {char: '💠', name: 'diamond with a dot'},
            {char: '🔔', name: 'bell'},
            {char: '⏰', name: 'alarm clock'},
            {char: '💬', name: 'speech balloon'},
            {char: '💭', name: 'thought balloon'},
            {char: '❤️', name: 'red heart'},
            {char: '💚', name: 'green heart'},
            {char: '💙', name: 'blue heart'},
            {char: '💜', name: 'purple heart'},
            {char: '💔', name: 'broken heart'},
            {char: '💥', name: 'collision'},
        ],
    },
];

const FLAT: readonly ProjectEmojiEntry[] = GROUPS.flatMap(group =>
    group.emojis.map(item => ({char: item.char, name: item.name, group: group.label})),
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
