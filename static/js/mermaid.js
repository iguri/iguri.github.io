/* ==========================================================================
   Mermaid 图表渲染与主题重绘脚本
   --------------------------------------------------------------------------
   原为 layouts/_markup/render-codeblock-mermaid.html 里的内联 <script>，现抽出到
   本文件；模板只负责输出图表容器与引入 mermaid.min.js / 本脚本（均 defer）。

   要点：
     1) mermaid 的 theme:'auto' 跟随操作系统深浅色，而本站主题由 data-theme 控制；
        这里显式按 data-theme 选择 themeVariables，统一使用适合深色代码块的配色。
     2) mermaid 渲染后会把 <pre> 替换成 SVG、源码丢失；模板另存了一份
        <script type="text/plain" class="mermaid-src"> 原文，主题切换时据此重绘。
     3) 重绘通过 promise 链外的防抖合并（120ms），避免连续切换主题时 mermaid.run
        并发重入导致 "Syntax error in text" 或空白图。
     4) 对外暴露 window.__mermaidRedraw，由 static/js/site-footer.js 的主题切换调用。
   ========================================================================== */
(function () {
    'use strict';

    /* 代码块底色是 --code-block-bg（浅色 rgb(28,29,33) / 深色 rgb(46,46,51)），
       两种模式下都是深底。因此 mermaid 统一走一套深底配色，只是把
       画布底色分别对齐到两种模式对应的代码块底色，保持观感一致。 */
    var COMMON = {
        primaryColor: "#40444c",         /* 节点填充：比两种底色都亮出层次 */
        primaryTextColor: "#d5d8de",     /* 节点文字 */
        primaryBorderColor: "#737c8a",   /* 节点描边：对两种底色对比均 ≥3 */
        secondaryColor: "#40444c",
        tertiaryColor: "#34363c",
        lineColor: "#8b929e",            /* 连线 */
        textColor: "#d5d8de",
        mainBkg: "#40444c",
        nodeBorder: "#737c8a",
        clusterBkg: "#26282e",
        clusterBorder: "#5a6270",
        edgeLabelBackground: "#1c1d21",
        noteBkgColor: "#40444c",
        noteTextColor: "#d5d8de",
        noteBorderColor: "#737c8a",
        fontSize: "15px"
    };

    /* 浅色模式：底色取 rgb(28,29,33) */
    var THEME_LIGHT = Object.assign({}, COMMON, {
        background: "#1c1d21",
        edgeLabelBackground: "#1c1d21"
    });

    /* 深色模式：底色取 rgb(46,46,51) */
    var THEME_DARK = Object.assign({}, COMMON, {
        background: "#2e2e33",
        edgeLabelBackground: "#2e2e33",
        clusterBkg: "#282a30"
    });

    function isDark() {
        return document.documentElement.dataset.theme === "dark";
    }

    function cfg() {
        return {
            startOnLoad: false,
            securityLevel: "loose",
            theme: "base",                       /* base 主题才会完整应用 themeVariables */
            themeVariables: isDark() ? THEME_DARK : THEME_LIGHT
        };
    }

    /* 从紧邻的 <script type="text/plain"> 取回原始源码（script 内容保留原始换行与缩进） */
    function sourceOf(node) {
        var wrap = node.closest(".mermaid-wrap");
        var src = wrap && wrap.querySelector("script.mermaid-src");
        return src ? src.textContent : node.textContent;
    }

    /* 串行化 + 防抖：连续快速切换主题时，上一次 mermaid.run 还是 async 未完成，
       并发重入会互相覆盖 DOM，表现为偶发的 "Syntax error in text" 或图空白。
       这里用定时器把短时间内的重复请求合并成一次重绘。 */
    var redrawQueued = false;
    var redrawTimer = null;

    function doRedraw() {
        if (!window.mermaid) return;
        var nodes = document.querySelectorAll("pre.mermaid");
        if (!nodes.length) return;

        nodes.forEach(function (n) {
            var src = sourceOf(n);
            if (!src) return;
            n.removeAttribute("data-processed");
            n.textContent = src;
        });

        try {
            window.mermaid.initialize(cfg());
            window.mermaid.run({ nodes: nodes });
        } catch (e) {
            console.warn("mermaid redraw failed:", e);
        }
    }

    function redraw() {
        if (redrawQueued) return;
        redrawQueued = true;
        if (redrawTimer) clearTimeout(redrawTimer);
        /* 略等一拍，让连续切换合并成一次重绘 */
        redrawTimer = setTimeout(function () {
            redrawQueued = false;
            doRedraw();
        }, 120);
    }

    function init() {
        if (!window.mermaid) return false;
        try {
            window.mermaid.initialize(cfg());
            window.mermaid.run({ nodes: document.querySelectorAll("pre.mermaid") });
            return true;
        } catch (e) {
            console.warn("mermaid init failed:", e);
            return false;
        }
    }

    /* mermaid.min.js 与本脚本均 defer，执行顺序有保证（mermaid 在前）；
       仍保留轮询兜底：CDN 慢或失败时最多等约 4s，随后放弃并提示。 */
    function boot() {
        if (init()) return;
        var tries = 0;
        var timer = setInterval(function () {
            if (init() || ++tries > 40) {   /* 最多等约 4s */
                clearInterval(timer);
                if (tries > 40) console.warn("mermaid 未能加载，图表保持为源码文本");
            }
        }, 100);
    }

    if (document.readyState === "complete") {
        boot();
    } else {
        window.addEventListener("load", boot, { once: true });
    }

    /* 暴露给主题切换脚本调用（见 static/js/site-footer.js 的 applyTheme） */
    window.__mermaidRedraw = redraw;
})();
