/* ==========================================================================
   站点全局页脚脚本
   --------------------------------------------------------------------------
   原先这些逻辑全部内联在 layouts/_partials/footer.html 里，现统一收拢到
   本文件，footer.html 只负责输出 <script> 标签并通过 data-* 传入文案/开关。

   包含功能：
     1. 顶部导航滚动位置记忆（#menu）
     2. 页内锚点平滑滚动（目标不存在时保留浏览器默认行为，不抛错）
     3. 回到顶部按钮显隐（#top-link）
     4. 主题切换（View Transitions 圆形扩散，尊重 prefers-reduced-motion）
     5. 代码块复制按钮（开关与 i18n 文案由 footer.html 的 data-* 传入）
     6. 正文图片灯箱 ViewImage（排除 .ech0-body：随笔卡片自己管理灯箱）

   加载顺序：footer.html 中 defer 引入；extend_footer.html 先以 defer 引入
   view-image.js，因此执行到本脚本时 window.ViewImage 已就绪（CDN 失败则跳过）。
   ========================================================================== */
(function () {
  'use strict';

  var script = document.currentScript;

  /* ---------- 1. 顶部导航滚动位置记忆 ---------- */
  var menu = document.getElementById('menu');
  if (menu) {
    var saved = localStorage.getItem('menu-scroll-position');
    if (saved) menu.scrollLeft = parseInt(saved, 10);

    var menuTimer;
    menu.addEventListener('scroll', function () {
      clearTimeout(menuTimer);
      menuTimer = setTimeout(function () {
        localStorage.setItem('menu-scroll-position', menu.scrollLeft);
      }, 150);
    }, { passive: true });
  }

  /* ---------- 2. 页内锚点平滑滚动 ---------- */
  document.querySelectorAll('a[href^="#"]').forEach(function (anchor) {
    anchor.addEventListener('click', function (e) {
      var id = this.getAttribute('href').substring(1);
      if (!id) return; // href="#"：交给浏览器默认行为

      // #top 是浏览器内置锚点（页面没有 id="top" 的元素），单独处理
      if (id === 'top') {
        e.preventDefault();
        var behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        window.scrollTo({ top: 0, behavior: behavior });
        history.replaceState(null, null, ' ');
        return;
      }

      var decoded = id;
      try { decoded = decodeURIComponent(id); } catch (err) {}
      var target = document.getElementById(decoded);
      if (!target) return; // 目标不存在：不要 preventDefault，避免空指针异常

      e.preventDefault();
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        target.scrollIntoView();
      } else {
        target.scrollIntoView({ behavior: 'smooth' });
      }
      // 键盘焦点跟随目标，下一次 Tab 从目标继续
      if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
      }
      target.focus({ preventScroll: true });
      history.pushState(null, null, '#' + id);
    });
  });

  /* ---------- 3. 回到顶部按钮显隐 ---------- */
  var topLink = document.getElementById('top-link');
  if (topLink) {
    var scrollTicking = false;
    window.addEventListener('scroll', function () {
      if (scrollTicking) return;
      scrollTicking = true;
      requestAnimationFrame(function () {
        var y = document.body.scrollTop || document.documentElement.scrollTop;
        topLink.classList.toggle('hidden', y <= window.innerHeight);
        scrollTicking = false;
      });
    }, { passive: true });
  }

  /* ---------- 4. 主题切换 ---------- */
  var toggleBtn = document.getElementById('theme-toggle');
  if (toggleBtn) {
    var root = document.documentElement;
    var DURATION = 800; // 与 theme-toggle.css 中动画时长保持一致

    var currentTheme = function () {
      return root.dataset.theme === 'dark' ? 'dark' : 'light';
    };
    var syncPressed = function () {
      toggleBtn.setAttribute('aria-pressed', currentTheme() === 'dark' ? 'true' : 'false');
    };
    var originFromButton = function () {
      var r = toggleBtn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    var radiusToCover = function (cx, cy) {
      var dx = Math.max(cx, window.innerWidth - cx);
      var dy = Math.max(cy, window.innerHeight - cy);
      return Math.hypot(dx, dy);
    };
    var applyTheme = function (next) {
      root.dataset.theme = next;
      try { localStorage.setItem('pref-theme', next); } catch (err) {}
      syncPressed();
      // 页面内有 mermaid 图时按新主题重绘
      if (typeof window.__mermaidRedraw === 'function') window.__mermaidRedraw();
    };

    toggleBtn.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce || typeof document.startViewTransition !== 'function') {
        applyTheme(next);
        return;
      }

      var origin = originFromButton();
      var r = radiusToCover(origin.x, origin.y);
      root.style.setProperty('--vt-x', origin.x + 'px');
      root.style.setProperty('--vt-y', origin.y + 'px');
      root.style.setProperty('--vt-r', r + 'px');
      root.style.setProperty('--vt-duration', DURATION + 'ms');

      var transition = document.startViewTransition(function () { applyTheme(next); });
      transition.finished.finally(function () {
        root.style.removeProperty('--vt-x');
        root.style.removeProperty('--vt-y');
        root.style.removeProperty('--vt-r');
        root.style.removeProperty('--vt-duration');
      });
    });

    syncPressed();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncPressed);
  }

  /* ---------- 5. 代码块复制按钮 ---------- */
  if (script && script.dataset.copyCode === '1') {
    var copyLabel = script.dataset.copyLabel || 'copy';
    var copiedLabel = script.dataset.copiedLabel || 'copied!';

    document.querySelectorAll('pre > code').forEach(function (codeblock) {
      var container = codeblock.parentNode ? codeblock.parentNode.parentNode : null;
      if (!container) return;

      var copyButton = document.createElement('button');
      copyButton.className = 'copy-code';
      copyButton.innerHTML = copyLabel;

      var copyingDone = function () {
        copyButton.innerHTML = copiedLabel;
        setTimeout(function () { copyButton.innerHTML = copyLabel; }, 2000);
      };

      copyButton.addEventListener('click', function () {
        if ('clipboard' in navigator) {
          navigator.clipboard.writeText(codeblock.textContent);
          copyingDone();
          return;
        }
        var range = document.createRange();
        range.selectNodeContents(codeblock);
        var selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        try {
          document.execCommand('copy');
          copyingDone();
        } catch (err) {}
        selection.removeRange(range);
      });

      if (container.classList.contains('highlight')) {
        container.appendChild(copyButton);
      } else if (container.parentNode && container.parentNode.firstChild === container) {
        // 含行号的 td，跳过
      } else if (codeblock.parentNode.parentNode.parentNode.parentNode.parentNode &&
        codeblock.parentNode.parentNode.parentNode.parentNode.parentNode.nodeName === 'TABLE') {
        codeblock.parentNode.parentNode.parentNode.parentNode.parentNode.appendChild(copyButton);
      } else {
        codeblock.parentNode.appendChild(copyButton);
      }
    });
  }

  /* ---------- 6. 正文图片灯箱 ---------- */
  if (window.ViewImage) {
    window.ViewImage.init('.post-content:not(.ech0-body) img');
  }
})();
