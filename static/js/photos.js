/* ==========================================================================
   相册页（layouts/photos.html）图片灯箱初始化
   --------------------------------------------------------------------------
   view-image.js 由 layouts/_partials/extend_footer.html 在每页以 defer 加载，
   本脚本同样 defer，且在 DOMContentLoaded 后执行，因此能拿到 ViewImage。
   样式见 assets/css/extended/photos.css。
   ========================================================================== */
document.addEventListener('DOMContentLoaded', function () {
  if (window.ViewImage) {
    window.ViewImage.init('.fullscreen img');
  }
});
