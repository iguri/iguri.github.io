/* ==========================================================================
   评论区脚本（配套 layouts/_partials/comments.html）
   --------------------------------------------------------------------------
   原内联在 comments.html 里，现收拢到本文件：
     1. 初始化 Twikoo 评论（envId 由 comments.html 的 data-env-id 传入；
        脚本加载失败时只警告，不阻塞下方按钮逻辑）
     2. 右下角「评论区」浮动按钮的显隐（滚到评论区附近自动隐藏）
     3. 点击浮动按钮时展开评论区
   ========================================================================== */
(function () {
  'use strict';

  var script = document.currentScript;
  var envId = script && script.dataset.envId;

  /* ---------- 1. Twikoo 初始化 ---------- */
  if (envId && typeof window.twikoo !== 'undefined') {
    try {
      window.twikoo.init({
        envId: envId,
        el: '#tcomment'
      });
    } catch (err) {
      console.warn('[twikoo] init failed:', err);
    }
  }

  /* ---------- 2/3. 评论区浮动按钮 ---------- */
  var comment = document.getElementById('comment');
  var bottomToComment = document.getElementById('bottom-comment');
  if (!comment || !bottomToComment) return;

  function updateButton() {
    var viewport = window.innerHeight || document.documentElement.clientHeight || document.body.clientHeight;
    var nearComment = comment.getBoundingClientRect().top <= viewport + 100;
    bottomToComment.style.visibility = nearComment ? 'hidden' : 'visible';
    bottomToComment.style.opacity = nearComment ? '0' : '1';
  }

  updateButton();
  window.addEventListener('scroll', updateButton, { passive: true });

  bottomToComment.addEventListener('click', function () {
    if (!comment.open) comment.open = true;
  });
})();
