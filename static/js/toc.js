/* ==========================================================================
   侧边目录（TOC）交互脚本
   --------------------------------------------------------------------------
   原为 layouts/_partials/toc.html 末尾的内联脚本，现拆到本文件，模板只负责
   渲染目录结构。配套样式：assets/css/extended/toc.css。

   功能：
     1. 根据宽度决定目录是否浮到正文右侧（.toc-container.wide）
     2. 滚动时高亮当前所在章节（.toc .active，只作用于目录内部）
     3. 标题 id 缺失/编码不一致时安全跳过，不抛异常

   依赖 CSS 变量（定义在 toc.css 的 :root）：--article-width / --toc-width / --toc-gap
   ========================================================================== */
(function () {
  'use strict';

  var container = document.getElementById('toc-container');
  if (!container) return;

  var links = Array.prototype.slice.call(container.querySelectorAll('.inner a[href^="#"]'));
  if (!links.length) return;

  var entries = links.map(function (a) {
    var raw = a.getAttribute('href').slice(1);
    var id = raw;
    try { id = decodeURIComponent(raw); } catch (err) {}
    return { link: a, el: document.getElementById(id) };
  }).filter(function (entry) { return !!entry.el; });
  if (!entries.length) return;

  /* ---------- 滚动高亮 ---------- */
  var activeLink = null;

  function setActive(entry) {
    if (entry.link === activeLink) return;
    if (activeLink) activeLink.classList.remove('active');
    activeLink = entry.link;
    activeLink.classList.add('active');
  }

  function updateActive() {
    var probe = window.innerHeight * 0.35; // 视口上方 35% 处作为判定线
    var current = entries[0];
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].el.getBoundingClientRect().top <= probe) current = entries[i];
      else break;
    }
    setActive(current);
  }

  var ticking = false;
  window.addEventListener('scroll', function () {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      updateActive();
      ticking = false;
    });
  }, { passive: true });

  /* ---------- 侧边定位 ---------- */
  function checkPosition() {
    var styles = getComputedStyle(document.documentElement);
    var main = parseInt(styles.getPropertyValue('--article-width'), 10) || 0;
    var toc = parseInt(styles.getPropertyValue('--toc-width'), 10) || 0;
    var gap = parseInt(styles.getPropertyValue('--toc-gap'), 10) || 16;
    var fits = document.body.scrollWidth - main - toc * 2 - gap * 4 > 0;
    container.classList.toggle('wide', fits);
  }

  window.addEventListener('resize', checkPosition, { passive: true });

  /* 脚本以 defer 加载，执行时 DOM 已解析完成 */
  checkPosition();
  updateActive();
})();
