(function () {
    'use strict';

    var SITE_ORIGIN = 'https://www.chenxiaosheng.com';
    var COUNT_URL = 'https://views.chenxiaosheng.com/v/count';
    var SEEDS_URL = '/theme/data/view-seeds.json';

    var fmt = (typeof Intl !== 'undefined' && Intl.NumberFormat)
        ? new Intl.NumberFormat('en-US')
        : { format: function (n) { return String(n); } };

    function fetchJson(url, opts) {
        return fetch(url, opts || { credentials: 'omit' })
            .then(function (r) {
                if (!r.ok) throw new Error('HTTP ' + r.status);
                return r.json();
            });
    }

    function isCount(value) {
        return Number.isSafeInteger(value) && value >= 0;
    }

    function init() {
        if (window.location.origin !== SITE_ORIGIN) return;

        var siteWrap = document.getElementById('site-stats-wrap');
        var articleWrap = document.getElementById('article-pv-wrap');
        var slug = articleWrap && document.body.dataset.slug;
        if (!siteWrap && !slug) return;

        var seeds = slug ? fetchJson(SEEDS_URL).catch(function () { return {}; }) : null;
        fetchJson(COUNT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            credentials: 'omit',
            body: slug || ''
        }).then(function (data) {
            if (!data) return;
            if (siteWrap && isCount(data.pv) && isCount(data.uv)) {
                document.getElementById('site-pv').textContent = fmt.format(data.pv);
                document.getElementById('site-uv').textContent = fmt.format(data.uv);
                siteWrap.hidden = false;
            }
            if (seeds && isCount(data.articlePv)) {
                return seeds.then(function (values) {
                    var seed = values && values[slug];
                    var total = (isCount(seed) ? seed : 0) + data.articlePv;
                    document.getElementById('article-pv').textContent = fmt.format(total);
                    articleWrap.hidden = false;
                });
            }
        }).catch(function (err) {
            console.warn('[views] stats unavailable:', err.message);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
