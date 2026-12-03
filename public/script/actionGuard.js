(function (global) {
    function isIconOnlyButton(btn) {
        return (
            btn.classList.contains('dd-wishlist-btn') ||
            btn.classList.contains('wishlist-btn') ||
            btn.classList.contains('dd-icon-btn') ||
            btn.classList.contains('btn-quantity') ||
            btn.classList.contains('btn-remove') ||
            btn.classList.contains('btn-delete') ||
            btn.classList.contains('btn-save') ||
            btn.classList.contains('btn-icon') ||
            btn.classList.contains('apply-coupon') ||
            btn.classList.contains('dd-search-submit')
        );
    }

    function setButtonLoading(btn, loadingText) {
        if (!btn) return function () {};
        const prevDisabled = btn.disabled;
        const prevHtml = btn.innerHTML;
        const prevMinWidth = btn.style.minWidth;
        const prevWidth = btn.style.width;
        const iconOnly = isIconOnlyButton(btn);

        btn.dataset.ddBusy = 'true';
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');

        if (btn.offsetWidth > 0) {
            if (iconOnly) {
                btn.style.width = btn.offsetWidth + 'px';
                btn.style.minWidth = btn.offsetWidth + 'px';
            } else {
                btn.style.minWidth = btn.offsetWidth + 'px';
            }
        }

        if (iconOnly || loadingText === '') {
            btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>';
        } else {
            const label = loadingText || 'Please wait...';
            btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>${label}</span>`;
        }

        return function restoreButton() {
            delete btn.dataset.ddBusy;
            btn.disabled = prevDisabled;
            btn.removeAttribute('aria-busy');
            btn.innerHTML = prevHtml;
            btn.style.minWidth = prevMinWidth;
            btn.style.width = prevWidth;
        };
    }

    async function ddLockButton(btn, asyncTask, loadingText) {
        if (!btn) {
            return asyncTask();
        }
        if (btn.dataset.ddBusy === 'true' || btn.disabled) {
            return null;
        }
        const restore = setButtonLoading(btn, loadingText);
        try {
            return await asyncTask();
        } finally {
            restore();
        }
    }

    // Automatically lock standard (non-preventDefault) form submissions against double-click
    document.addEventListener('submit', function (event) {
        if (event.defaultPrevented) return;
        const form = event.target;
        if (!form || form.hasAttribute('data-no-lock')) return;

        const submitBtn = event.submitter || form.querySelector('button[type="submit"], input[type="submit"]');
        if (!submitBtn || submitBtn.tagName === 'INPUT') {
            if (submitBtn) {
                if (submitBtn.dataset.ddBusy === 'true') {
                    event.preventDefault();
                    return;
                }
                submitBtn.dataset.ddBusy = 'true';
                submitBtn.disabled = true;
            }
            return;
        }

        if (submitBtn.dataset.ddBusy === 'true') {
            event.preventDefault();
            return;
        }
        const customText = submitBtn.getAttribute('data-loading-text');
        setButtonLoading(submitBtn, customText !== null ? customText : 'Submitting...');
    });

    global.ddLockButton = ddLockButton;
    global.ddSetButtonLoading = setButtonLoading;
})(window);
