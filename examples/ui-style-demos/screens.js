/*
 * 入口页逻辑：风格 tab / 画面 tab / 明暗切换 / 缩放 / 交互差异对照表 / 事实卡。
 * 事实卡里的版本与依赖为 2026-11-28 当天从 npm registry 实测查询的结果。
 */
(function () {
  var STYLES = {
    m3: {
      label: 'Material 3',
      file: 'm3.html',
      title: 'Material 3（react-native-paper 观感）',
      lib: 'react-native-paper',
      version: '5.15.5（npm latest · 2026-11-28 查询）',
      authentic: 'real',
      authenticLabel: '真实库样式',
      deps: '纯 JS 实现，无必装原生模块；peerDependencies 只要求 react-native-safe-area-context。用到 Icon 组件才需要 react-native-vector-icons（Android 要在 gradle 里配置字体）。',
      cost: '裸 RN 0.85 工程接入代价最低：npm install 即用，包一层 Provider 即可换肤。',
      origin: '真实 @material/web 2.5.0 组件（md-filled-button / md-filter-chip / md-list-item / md-menu / md-fab / md-circular-progress，esm.sh CDN）。界面按 M3 规范组织：可收起的 large top app bar、右上 ⋮ 溢出菜单、FAB 新建入口、长按多选时顶栏变 contextual app bar（已选 1 项）、分组设置 list（分组小字标题 + inset 分隔线 + leading icon）、M3 navigation bar（indicator pill）、filter chips 单选、Snackbar 反馈、列表顶部 pull-to-refresh 指示。项目管理五种形态（drawer / switcher / chips / drilldown / grouped）按同一规范组织：drawer = modal navigation drawer（分组标题 + active pill）、切换器 = 标题下 M3 menu、标签 = filter chips 横滚、下钻 = 列表 + extended FAB、分组 = 列表分组头。',
      spec: 'm3.material.io（components/top-app-bar、fab、navigation-bar、menus、snackbar、filter-chips、segmented-button；contextual app bar 见 Top app bar 规范页；navigation drawer 见 components/navigation-drawer）',
      factNote: '图标为 Material Symbols Rounded 字体（jsdelivr 自托管包 material-symbols@0.49.0，未走 Google Fonts）。本页多选惯例用 contextual app bar 呈现，未再放 bottom sheet 样例。'
    },
    heroui: {
      label: 'HeroUI',
      file: 'heroui.html',
      title: 'HeroUI（HeroUI Native 观感）',
      lib: 'heroui-native（HeroUI Native）',
      version: '1.1.1（npm latest · 2026-11-28 查询）',
      authentic: 'real',
      authenticLabel: '真实库样式',
      deps: 'peerDependencies 要求：react-native ≥ 0.81、react ≥ 19、react-native-reanimated 4 + react-native-worklets、react-native-gesture-handler、react-native-screens、react-native-svg、safe-area-context、expo-blur、@lodev09/react-native-true-sheet、tailwind-variants / tailwind-merge。',
      cost: '接入代价高：一整组原生模块要随 app 编译（reanimated 4 / worklets / svg / screens / true-sheet），expo-blur 在裸 RN 工程里还要接 expo 模块。',
      origin: '真实 @heroui/styles 3.2.8 的官方编译产物 heroui.min.css（jsdelivr CDN，含 [data-theme=dark] 深色变量），类名按官方约定：.button--primary、.card--default、.chip--success、.tabs__tab、.modal__dialog、.popover + .menu、.toast--success。界面按 HeroUI 惯例组织：新建入口在顶栏右侧按钮组（不用 FAB）、行尾 ⋯ dropdown、表单放 Modal、切换用官方 Tabs 组件、状态用 Chip、反馈用 Toast、空状态是插画位 + 标题 + primary 按钮、底部导航为悬浮圆角 tab 条。项目管理五种形态：drawer = 左侧滑出面板、切换器 = 标题 ▾ + popover、标签 = Chip 横滚、下钻 = 项目卡片列表、分组 = 分组头行 + 缩进卡片。',
      spec: 'heroui.com（components：button / chip / tabs / modal / popover / menu / toast / drawer；本页样式即 @heroui/styles 包内对应组件 CSS）',
      factNote: '深浅色都走官方变量，无手写配色。图标为内联 SVG（lucide 风格），与 HeroUI 文档示例一致。'
    },
    shadcn: {
      label: 'shadcn · gluestack',
      file: 'shadcn.html',
      title: 'shadcn / gluestack 观感',
      lib: 'gluestack-ui + React Native Reusables',
      version: 'gluestack-ui 5.0.3 · @react-native-reusables/cli 0.7.1（npm latest · 2026-11-28 查询）',
      authentic: 'approx',
      authenticLabel: '按 token 手写',
      deps: '两者都是组件源码直接拷进工程（copy-in），样式走 NativeWind 4.2.7 / Tailwind；除交互组件常用的 reanimated、gesture-handler 外无新增原生模块。',
      cost: '接入代价中等：跑一次 CLI 脚手架 + Tailwind/NativeWind 配置，之后按需拷组件，没有整体运行时依赖。',
      origin: '按 ui.shadcn.com 的组件模式与官方 zinc 色板 token 手写（无可直接引用的 CSS 产物）：表单用底部 Sheet、协议选择用 Popover + Command（combobox，展示打开态）、行操作是 ghost icon button 触发的 DropdownMenu（展示打开态）、反馈用 sonner 风格 Toast（右下）、列表是 border + divide-y 紧凑排法 + badge 状态、底部导航是 muted pill 内的 ghost tabs、空状态一行字 + outline 按钮。项目管理五种形态：drawer = 左侧 Sheet 面板、切换器 = DropdownMenu（当前带勾）、标签 = 圆角 chip 横滚、下钻 = 紧凑项目列表、分组 = 分组头 + 缩进列表。',
      spec: 'ui.shadcn.com（components：sheet / dropdown-menu / command / toast / badge / tabs；色板为 ui.shadcn.com/themes 的 zinc）',
      factNote: '标注为「按 token 手写」，不是真实库产物。图标为内联 SVG（lucide）。'
    }
  };

  var SCREENS = {
    home: '主页',
    drawer: '侧边栏',
    switcher: '顶栏切换器',
    chips: '项目标签',
    drilldown: '逐级下钻',
    grouped: '分组折叠',
    session: '会话详情',
    providers: '服务商列表',
    'providers-empty': '列表空状态',
    form: '新建服务商',
    menu: '更多菜单'
  };

  /* 项目管理交互对照（只写各风格里的形态与该形态固有代价，不做评价） */
  var PROJECTS_COMPARE = [
    {
      label: '侧边栏',
      m3: 'modal navigation drawer：88% 宽左滑出，分组标题 + active 项 pill 指示',
      heroui: '左侧滑出圆角面板（overlay 底 + 右侧大圆角）',
      shadcn: '左侧 Sheet 面板（border-r + 黑色 60% 遮罩）',
      cost: '主页保持满屏；入口在 ☰ 后，切项目需要两次点击'
    },
    {
      label: '顶栏切换器',
      m3: '标题变 ▾ 按钮，M3 menu 在标题下左对齐，底部集中「管理项目/新建项目」',
      heroui: '标题 ▾ 触发 popover，当前项目带勾，行尾 ⋯ 管理入口',
      shadcn: '标题 ▾ 触发 DropdownMenu，当前带勾，底部集中管理/新建',
      cost: '切项目一次点击；项目多时浮层内滚动，浮层会盖住列表'
    },
    {
      label: '项目标签',
      m3: '顶栏下横向滚动 filter chips，末尾 assist chip「＋管理」',
      heroui: '横滚 Chip 行（当前实色，其余 soft）+「＋管理」',
      shadcn: '横滚圆角 chip（当前实色，其余描边）+ 虚线「＋管理」',
      cost: '当前项目常驻可见；常驻占一行高度，项目多时横向滚动'
    },
    {
      label: '逐级下钻',
      m3: '首层项目 list（会话数 + 更新时间 + ⋮）+ extended FAB 新建项目',
      heroui: '首层项目卡片列表 + 顶栏「新建项目」按钮',
      shadcn: '首层紧凑项目列表 + 顶栏「新建项目」按钮',
      cost: '多一层导航，切项目要返回再进；项目多时结构最清晰'
    },
    {
      label: '分组折叠',
      m3: '列表分组头（图标 + 名称 + 会话数 + ⋮ + 箭头），当前项目默认展开',
      heroui: '分组头行 + 缩进卡片，可点击展开/收起',
      shadcn: '分组头行 + 缩进 divide-y 列表，可点击展开/收起',
      cost: '多项目会话同屏可见；列表更长，单项目时分组头是多余层级'
    }
  ];

  var COMPARE = [
    {
      label: '新建入口',
      m3: 'FAB（右下悬浮；主页为带文字的 extended FAB）',
      heroui: '顶栏右侧 primary 按钮 + ⋯ 按钮组（不用 FAB）',
      shadcn: '顶栏右侧 primary 按钮；空状态再配 outline 按钮'
    },
    {
      label: '行内操作',
      m3: '行尾 ⋮ 溢出菜单；长按进多选，顶栏变 contextual app bar（已选 1 项）',
      heroui: '每行行尾 ⋯ dropdown',
      shadcn: '行尾 ghost icon button → DropdownMenu'
    },
    {
      label: '表单容器',
      m3: '全屏页（app bar + 底部主按钮）',
      heroui: 'Modal（居中对话框 + 取消/创建按钮组）',
      shadcn: 'Sheet（底部滑出面板 + 拖动把手）'
    },
    {
      label: '菜单打开态',
      m3: 'contextual top app bar + 多选行',
      heroui: 'Popover + Menu 从行尾 ⋯ 弹出',
      shadcn: 'DropdownMenu 面板（带图标与分隔线）'
    },
    {
      label: '协议选择',
      m3: 'filter chips（单选，选中带勾）',
      heroui: 'Chip 组（选中实色）',
      shadcn: 'Popover + Command combobox（可过滤）'
    },
    {
      label: '底部导航',
      m3: 'Navigation bar（active 项有 indicator pill）',
      heroui: '悬浮圆角 tab 条（accent 色 + 下划短线）',
      shadcn: 'muted pill 内的 ghost tabs'
    },
    {
      label: '空状态',
      m3: '大图标 + 文案（入口留给 FAB）',
      heroui: '插画位 + 标题 + primary 按钮',
      shadcn: '一行字 + outline 按钮'
    },
    {
      label: '操作反馈',
      m3: 'Snackbar（inverse 色条，底部）',
      heroui: 'Toast（顶部浮层）',
      shadcn: 'Toast（sonner 风格，右下）'
    },
    {
      label: '设置页布局',
      m3: '分组 list：分组小字标题 + inset 分隔线 + leading icon',
      heroui: '卡片行（圆角 + 阴影）',
      shadcn: 'border + divide-y 紧凑行'
    }
  ];

  var state = {
    style: 'm3',
    screen: 'session',
    scheme: 'light',
    zoom: 0.8
  };

  function $(id) {
    return document.getElementById(id);
  }

  function buildTabs() {
    var styleRow = $('style-tabs');
    Object.keys(STYLES).forEach(function (key) {
      var s = STYLES[key];
      var b = document.createElement('button');
      b.dataset.style = key;
      b.innerHTML = '<span class="authentic-dot ' + s.authentic + '"></span>' + s.label;
      b.title = s.authenticLabel;
      b.addEventListener('click', function () {
        state.style = key;
        render();
      });
      styleRow.appendChild(b);
    });

    var screenRow = $('screen-tabs');
    Object.keys(SCREENS).forEach(function (key) {
      var b = document.createElement('button');
      b.dataset.screen = key;
      b.textContent = SCREENS[key];
      b.addEventListener('click', function () {
        state.screen = key;
        render();
      });
      screenRow.appendChild(b);
    });

    $('scheme-light').addEventListener('click', function () {
      state.scheme = 'light';
      render();
    });
    $('scheme-dark').addEventListener('click', function () {
      state.scheme = 'dark';
      render();
    });

    var zoomSel = $('zoom');
    zoomSel.addEventListener('change', function () {
      state.zoom = parseFloat(zoomSel.value);
      $('phone-wrap').style.zoom = String(state.zoom);
    });

    var compareBody = $('compare-body');
    COMPARE.forEach(function (row) {
      var tr = document.createElement('tr');
      var th = document.createElement('th');
      th.textContent = row.label;
      tr.appendChild(th);
      var cells = [row.m3, row['heroui'], row.shadcn];
      cells.forEach(function (text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });
      compareBody.appendChild(tr);
    });

    /* 项目管理交互对照：形态行 + 末行「代价」汇总（只写事实） */
    var projectsBody = $('projects-body');
    PROJECTS_COMPARE.forEach(function (row) {
      var tr = document.createElement('tr');
      var th = document.createElement('th');
      th.textContent = row.label;
      tr.appendChild(th);
      [row.m3, row['heroui'], row.shadcn].forEach(function (text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });
      projectsBody.appendChild(tr);
    });
  }

  function render() {
    var s = STYLES[state.style];

    Array.prototype.forEach.call($('style-tabs').children, function (b) {
      b.classList.toggle('active', b.dataset.style === state.style);
    });
    Array.prototype.forEach.call($('screen-tabs').children, function (b) {
      b.classList.toggle('active', b.dataset.screen === state.screen);
    });
    $('scheme-light').classList.toggle('active', state.scheme === 'light');
    $('scheme-dark').classList.toggle('active', state.scheme === 'dark');

    $('frame').src = s.file + '?screen=' + state.screen + '&scheme=' + state.scheme;

    $('facts-title').textContent = s.title;
    $('facts-badge').textContent = s.authenticLabel;
    $('facts-badge').className = 'origin-badge ' + s.authentic;
    $('facts-lib').textContent = s.lib + ' · ' + s.version;
    $('facts-deps').textContent = s.deps;
    $('facts-cost').textContent = s.cost;
    $('facts-origin').textContent = s.origin;
    $('facts-spec').textContent = s.spec;
    $('facts-note').textContent = s.factNote;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      buildTabs();
      render();
    });
  } else {
    buildTabs();
    render();
  }
})();
