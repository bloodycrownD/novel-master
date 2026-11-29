/*
 * 各风格页（m3.html / heroui.html / shadcn.html）共用的启动逻辑：
 * 1. 从 URL 参数读 scheme（light/dark），按各库的约定挂到 <html> 上：
 *    - data-scheme：m3.html 与 shadcn.html 自己的 token 样式用；
 *    - data-theme：HeroUI 官方 CSS 的深色变量选择器是 [data-theme="dark"]；
 *    - .dark class：shadcn 惯例（Tailwind darkMode: 'class'）。
 * 2. 从 URL 参数读 screen（session / providers / providers-empty / form / menu），
 *    只显示对应 .screen[data-screen]，其余隐藏。
 */
(function () {
  var params = new URLSearchParams(location.search);
  var scheme = params.get('scheme') === 'dark' ? 'dark' : 'light';
  var screen = params.get('screen') || 'session';

  document.documentElement.dataset.scheme = scheme;
  document.documentElement.dataset.theme = scheme;
  document.documentElement.classList.toggle('dark', scheme === 'dark');

  function activate() {
    var screens = document.querySelectorAll('.screen');
    for (var i = 0; i < screens.length; i++) {
      var el = screens[i];
      el.classList.toggle('active', el.dataset.screen === screen);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', activate);
  } else {
    activate();
  }
})();
