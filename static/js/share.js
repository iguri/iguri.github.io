/* ==========================================================================
   分享栏「复制链接」按钮
   --------------------------------------------------------------------------
   原为 layouts/_partials/share_icons.html 里的内联 copyTxt()（alert + execCommand）。
   改为事件绑定 + Clipboard API，失败时回退到 execCommand；不再弹 alert，
   改为短暂切换按钮 title 作为反馈。
   模板：layouts/_partials/share_icons.html
   ========================================================================== */
(function () {
  'use strict';

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (err) {}
    document.body.removeChild(ta);
    return ok;
  }

  document.querySelectorAll('.share-copy').forEach(function (btn) {
    var originalTitle = btn.getAttribute('title') || '复制本文链接';
    var timer;
    var feedback = function (ok) {
      btn.setAttribute('title', ok ? '链接已复制' : '复制失败，请手动复制');
      clearTimeout(timer);
      timer = setTimeout(function () { btn.setAttribute('title', originalTitle); }, 1600);
    };

    btn.addEventListener('click', function () {
      var url = btn.getAttribute('data-url') || window.location.href;
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(function () {
          feedback(true);
        }, function () {
          feedback(fallbackCopy(url));
        });
      } else {
        feedback(fallbackCopy(url));
      }
    });
  });
})();
