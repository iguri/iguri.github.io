/*
 * 站点覆盖文件：本文件覆盖 themes/PaperMod/assets/js/fastsearch.js
 * （不修改 themes/ 下的主题文件；Hugo resources.Get 优先读取站点 assets/ 目录）
 *
 * 相对主题原版的修改：
 * 1. 索引加载健壮化：优先使用页面 <link preload> 的 URL，再依次回退
 *    ../index.json 与 /index.json，避免 baseURL 变化或多语言子目录时 404。
 * 2. 加载/错误/空结果状态提示：通过 #searchStatus 容器给出用户可见反馈
 *    （原版失败时仅 console.error，用户无感知；输入框过早启用导致搜索无响应）。
 * 3. 支持 [params.fuseOpts] 的 limit（原版读取该键但站点配置从未提供）。
 * 4. 短查询提示：按 minMatchCharLength 提示最少输入字符数。
 * 5. 键盘导航的 .focus 清除范围收窄到 .searchResults 内，避免误伤页面其他元素。
 * 6. renderResults 跳过缺少 permalink 的脏数据项。
 */
import * as params from '@params';

const resList = document.getElementById('searchResults');
const sInput = document.getElementById('searchInput');
const searchBox = document.getElementById('searchbox');
// 站点新增的状态提示容器（见 layouts/search.html）
const statusBox = document.getElementById('searchStatus');

let fuse;
let currentElement = null;
let firstResult = null;
let lastResult = null;

const defaultFuseOptions = {
    distance: 100,
    threshold: 0.4,
    ignoreLocation: true,
    keys: ['title', 'permalink', 'summary', 'content']
};

// Hugo 注入 @params 时会把 TOML 键名小写化，故此处按小写键读取
const buildFuseOptions = () => {
    if (!params.fuseOpts) {
        return defaultFuseOptions;
    }

    return {
        isCaseSensitive: params.fuseOpts.iscasesensitive ?? false,
        includeScore: params.fuseOpts.includescore ?? false,
        includeMatches: params.fuseOpts.includematches ?? false,
        minMatchCharLength: params.fuseOpts.minmatchcharlength ?? 1,
        shouldSort: params.fuseOpts.shouldsort ?? true,
        findAllMatches: params.fuseOpts.findallmatches ?? false,
        keys: params.fuseOpts.keys ?? defaultFuseOptions.keys,
        location: params.fuseOpts.location ?? 0,
        threshold: params.fuseOpts.threshold ?? defaultFuseOptions.threshold,
        distance: params.fuseOpts.distance ?? defaultFuseOptions.distance,
        ignoreLocation: params.fuseOpts.ignorelocation ?? defaultFuseOptions.ignoreLocation
    };
};

const fuseOptions = buildFuseOptions();
const minMatchLength = Math.max(1, Number(fuseOptions.minMatchCharLength) || 1);
const resultLimit = Number(params.fuseOpts?.limit);
const searchLimit = Number.isFinite(resultLimit) && resultLimit > 0 ? resultLimit : 0;

// 统一的可见状态提示；isError 时用错误样式（见 assets/css/extended/search.css）
const setStatus = (text, isError) => {
    if (!statusBox) {
        return;
    }

    statusBox.textContent = text || '';
    statusBox.classList.toggle('is-visible', Boolean(text));
    statusBox.classList.toggle('is-error', Boolean(text) && Boolean(isError));
};

const debounce = (fn, delay) => {
    let timeout;
    return (...args) => {
        clearTimeout(timeout);
        window.setTimeout(() => fn(...args), delay);
    };
};

const reset = () => {
    currentElement = null;
    firstResult = null;
    lastResult = null;

    if (resList) {
        resList.innerHTML = '';
    }

    if (sInput) {
        sInput.value = '';
        sInput.focus();
    }

    setStatus('');
};

const setActiveResult = (element) => {
    // 只在搜索结果列表内清除高亮，避免误伤页面其他带 .focus 类的元素
    document.querySelectorAll('.searchResults .focus').forEach((item) => item.classList.remove('focus'));

    if (!element) {
        return;
    }

    element.focus();
    element.parentElement?.classList.add('focus');
    currentElement = element;
};

const renderResults = (results) => {
    if (!resList) {
        return;
    }

    if (!Array.isArray(results) || results.length === 0) {
        resList.innerHTML = '';
        firstResult = lastResult = currentElement = null;
        return;
    }

    const fragment = document.createDocumentFragment();

    for (const result of results) {
        const item = result?.item;

        // 跳过缺少链接的脏数据项
        if (!item?.permalink) {
            continue;
        }

        const li = document.createElement('li');
        const titleText = document.createTextNode(item.title || item.permalink);
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '24');
        svg.setAttribute('height', '24');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.classList.add('feather', 'feather-chevrons-right');

        svg.innerHTML = '<polyline points="13 17 18 12 13 7"></polyline><polyline points="6 17 11 12 6 7"></polyline>';

        // 整行覆盖链接：与主题 .entry-link 的绝对定位样式配合
        const link = document.createElement('a');
        link.className = 'entry-link';
        link.href = item.permalink;
        link.setAttribute('aria-label', item.title || item.permalink);

        li.appendChild(titleText);
        li.appendChild(svg);
        li.appendChild(link);
        fragment.appendChild(li);
    }

    resList.innerHTML = '';
    resList.appendChild(fragment);
    firstResult = resList.firstElementChild;
    lastResult = resList.lastElementChild;
    currentElement = null;
};

const performSearch = () => {
    if (!sInput) {
        return;
    }

    const query = sInput.value.trim();

    if (!query) {
        renderResults([]);
        setStatus('');
        return;
    }

    if (!fuse) {
        setStatus('搜索索引还没加载好，请稍候再试。', true);
        return;
    }

    if (query.length < minMatchLength) {
        renderResults([]);
        setStatus(`请输入至少 ${minMatchLength} 个字符再搜索。`);
        return;
    }

    // 按配置的 limit 截断结果数
    const results = searchLimit ? fuse.search(query, { limit: searchLimit }) : fuse.search(query);
    renderResults(results);

    if (results.length === 0) {
        setStatus(`没有找到与「${query}」相关的文章，换个关键词试试。`);
    } else {
        setStatus('');
    }
};

// 候选索引 URL：preload 声明优先，其次相对路径与站点根路径
const getIndexUrls = () => {
    const candidates = [];
    const preloaded = document.querySelector('link[rel="preload"][as="fetch"]');

    if (preloaded?.href) {
        candidates.push(preloaded.href);
    }

    candidates.push('../index.json', '/index.json', 'index.json');

    return [...new Set(candidates)];
};

// 依次尝试候选 URL，全部失败才抛错
const loadIndex = async () => {
    let lastError = null;

    for (const url of getIndexUrls()) {
        try {
            const response = await fetch(url, { headers: { Accept: 'application/json' } });

            if (!response.ok) {
                lastError = new Error(`Search index load failed: ${response.status} (${url})`);
                continue;
            }

            const data = await response.json();

            if (Array.isArray(data)) {
                return data;
            }

            lastError = new Error(`Search index is not a list (${url})`);
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError ?? new Error('Search index unavailable');
};

// 索引就绪后才启用输入框，失败时保持禁用并提示
const initSearch = async () => {
    if (!sInput || !resList) {
        return;
    }

    setStatus('正在加载搜索索引…');

    try {
        const data = await loadIndex();
        fuse = new Fuse(data, fuseOptions);

        sInput.disabled = false;
        setStatus('');
        sInput.focus();

        if (sInput.value.trim()) {
            performSearch();
        }
    } catch (error) {
        console.error(error);
        sInput.disabled = true;
        setStatus('搜索索引加载失败，请刷新页面重试。', true);
    }
};

window.addEventListener('load', initSearch);

sInput?.addEventListener('input', debounce(performSearch, 150));

sInput?.addEventListener('search', () => {
    if (!sInput.value) {
        reset();
    } else {
        performSearch();
    }
});

// 键盘导航：↑↓ 选择结果、→ 打开、Esc 清空（保持主题原有行为）
document.addEventListener('keydown', (event) => {
    if (!sInput || !resList) {
        return;
    }

    const { key } = event;
    const active = document.activeElement;
    const isInSearchBox = searchBox?.contains(active) || active === sInput;

    if (key === 'Escape') {
        if (sInput.value || firstResult) {
            reset();
        }

        return;
    }

    if (!firstResult || !isInSearchBox) {
        return;
    }

    if (key === 'ArrowDown') {
        event.preventDefault();

        if (active === sInput) {
            setActiveResult(firstResult.querySelector('.entry-link'));
        } else if (active?.parentElement !== lastResult) {
            setActiveResult(active?.parentElement?.nextElementSibling?.querySelector('.entry-link'));
        }
    } else if (key === 'ArrowUp') {
        event.preventDefault();

        if (active?.parentElement === firstResult) {
            setActiveResult(sInput);
        } else if (active !== sInput) {
            setActiveResult(active?.parentElement?.previousElementSibling?.querySelector('.entry-link'));
        }
    } else if (key === 'ArrowRight') {
        if (active?.matches?.('.entry-link')) {
            active.click();
        }
    }
});
