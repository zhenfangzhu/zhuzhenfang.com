(() => {
    const status = document.querySelector("[data-visit-stats-status]");
    // Never send local preview visits or file paths to the public counter.
    if (window.location?.protocol === "file:" || ["localhost", "127.0.0.1", "[::1]"].includes(window.location?.hostname)) {
        if (status) status.hidden = true;
        return;
    }
    let failStatistics = () => {};

    if (status) {
        const values = ["site_pv", "site_uv"].map((name) =>
            document.getElementById(`busuanzi_value_${name}`)
        );
        let complete = false;
        let timeout;
        failStatistics = () => {
            if (complete) return;
            status.querySelector("[data-visit-stats-loading]").hidden = true;
            status.querySelector("[data-visit-stats-error]").hidden = false;
        };

        // Keep observing after a timeout: a late response should still replace
        // the fallback with the real counts.
        const observer = new MutationObserver(() => {
            if (!values.every((value) => value && /^\d+$/.test(value.textContent.trim()))) return;
            complete = true;
            window.clearTimeout(timeout);
            status.hidden = true;
            observer.disconnect();
        });
        values.forEach((value) => {
            if (value) observer.observe(value, { childList: true, characterData: true, subtree: true });
        });
        timeout = window.setTimeout(failStatistics, 8000);
    }

    function loadStatistics() {
        // A slow counter must never hold the page's load event open.
        window.setTimeout(() => {
            if (!status) {
                // Only the homepage displays totals. Count other visits without
                // granting a third-party script access to the editor or local data.
                const callback = "BusuanziCallback_" + Math.floor(Math.random() * 2 ** 40);
                fetch("https://busuanzi.ibruce.info/busuanzi?jsonpCallback=" + callback, {
                    mode: "no-cors",
                    credentials: "include",
                    referrer: location.origin + location.pathname,
                    referrerPolicy: "no-referrer-when-downgrade",
                    cache: "no-store",
                    keepalive: true
                }).catch(() => {});
                return;
            }
            const script = document.createElement("script");
            script.async = true;
            script.src = "https://busuanzi.ibruce.info/busuanzi/2.3/busuanzi.pure.mini.js";
            script.onerror = failStatistics;
            document.head.appendChild(script);
        }, 0);
    }

    if (document.readyState === "complete") {
        loadStatistics();
    } else {
        window.addEventListener("load", loadStatistics, { once: true });
    }
})();
