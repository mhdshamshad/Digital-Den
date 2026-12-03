document.addEventListener("DOMContentLoaded", function() {
    function renderCartSummary(cart, coupons) {
        if (!cart) return;

        const subtotalLabel = document.getElementById('cartSubtotalLabel');
        const subtotalEl = document.getElementById('cartSubtotal');
        const discountEl = document.getElementById('cartDiscount');
        const shippingEl = document.getElementById('cartShipping');
        const taxEl = document.getElementById('cartTax');
        const totalEl = document.getElementById('cartTotal');
        const appliedDiscountsEl = document.getElementById('appliedDiscounts');
        const promoCodeInput = document.getElementById('promoCode');
        const checkoutBtn = document.getElementById('checkoutBtn');

        const itemCount = typeof cart.itemCount === 'number'
            ? cart.itemCount
            : (cart.items || []).filter(item => !item.isDiscontinued && item.product?.status !== 'Out of stock')
                .reduce((total, item) => total + (item.quantity || 0), 0);

        if (subtotalLabel) subtotalLabel.textContent = `Subtotal (${itemCount} items)`;
        if (subtotalEl) subtotalEl.textContent = `₹${Number(cart.subtotal || 0).toFixed(2)}`;
        if (discountEl) discountEl.textContent = `-₹${Number(cart.discount || 0).toFixed(2)}`;
        if (shippingEl) shippingEl.textContent = `₹${Number(cart.shipping || 0).toFixed(2)}`;
        if (taxEl) taxEl.textContent = `₹${Number(cart.tax || 0).toFixed(2)}`;
        if (totalEl) totalEl.textContent = `₹${Number(cart.totalAmount || 0).toFixed(2)}`;

        if (appliedDiscountsEl) {
            if (cart.couponCode && Number(cart.couponDiscount || 0) > 0) {
                appliedDiscountsEl.innerHTML = `
                    <div class="discount-item">
                        <span>Coupon (${cart.couponCode}) applied - You saved ₹${Number(cart.couponDiscount).toFixed(2)}</span>
                    </div>
                `;
            } else {
                appliedDiscountsEl.innerHTML = '';
            }
        }

        if (promoCodeInput) {
            promoCodeInput.value = cart.couponCode || '';
        }

        if (checkoutBtn) {
            const hasAvailable = (cart.items || []).some(
                item => !item.isDiscontinued && item.product?.status !== 'Out of stock'
            );
            checkoutBtn.disabled = !hasAvailable;
        }

        if (Array.isArray(coupons)) {
            const toggleBtn = document.getElementById('couponToggleBtn');
            const dropdown = document.getElementById('couponDropdown');
            if (toggleBtn) {
                toggleBtn.textContent = `View Available Coupons (${coupons.length})`;
            }
            if (dropdown) {
                dropdown.innerHTML = coupons.map(coupon => `
                    <div class="coupon-item">
                        <div class="coupon-code">${coupon.code}</div>
                        <div class="coupon-description">
                            ${coupon.type === 'Percentage' ? `${coupon.discount}% off` : `₹${coupon.discount} off`}
                            ${coupon.minPurchase > 0 ? `(Min. ₹${coupon.minPurchase})` : ''}
                        </div>
                        <button class="apply-coupon" data-code="${coupon.code}">Apply</button>
                    </div>
                `).join('');
            }
        }
    }

    function showEmptyCartIfNeeded() {
        const cartItemsContainer = document.getElementById('cartItems');
        if (cartItemsContainer && !cartItemsContainer.querySelector('.cart-item')) {
            cartItemsContainer.innerHTML = `
                <div class="alert alert-info text-center">
                    Your cart is empty. <a href="/products" class="alert-link">Start shopping now!</a>
                </div>
            `;
        }
    }

    // Quantity increase
    document.querySelectorAll(".btn-quantity.increase").forEach(button => {
        button.addEventListener("click", async function () {
            const cartItem = this.closest(".cart-item");
            const productId = cartItem.dataset.productId;
            const runLock = window.ddLockButton || ((_, fn) => fn());
            await runLock(this, () => updateCartQuantity(productId, 1, cartItem), "");
        });
    });

    // Quantity decrease
    document.querySelectorAll('.btn-quantity.decrease').forEach(button => {
        button.addEventListener('click', async function () {
            const cartItem = this.closest(".cart-item");
            const productId = cartItem.dataset.productId;
            const input = this.parentNode.querySelector(".quantity-input");
            const currentValue = parseInt(input.value);
            if (currentValue > 1) {
                const runLock = window.ddLockButton || ((_, fn) => fn());
                await runLock(this, () => updateCartQuantity(productId, -1, cartItem), "");
            }
        });
    });

    async function updateCartQuantity(productId, quantity, cartItem) {
        try {
            cartItem.classList.add('updating');
            const response = await fetch("/cart/update", {
                method: "POST",
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ productId, quantity })
            });

            const data = await response.json();
            cartItem.classList.remove('updating');

            if (data.success) {
                const updatedItem = (data.cart?.items || []).find(
                    item => String(item.product?.id) === String(productId)
                );
                if (updatedItem) {
                    const input = cartItem.querySelector('.quantity-input');
                    if (input) input.value = updatedItem.quantity;
                } else {
                    cartItem.remove();
                    showEmptyCartIfNeeded();
                }
                renderCartSummary(data.cart, data.coupons);
            } else {
                Swal.fire({
                    icon: "error", title: "Error", text: data.message || 'Invalid form validations..!',
                    showConfirmButton: "OK", timer: 1500, timerProgressBar: true
                })
                .then(() => {
                    if (data.redirect) {
                        window.location = data.redirect;
                    }
                });
            }
        } catch (error) {
            cartItem.classList.remove('updating');
            console.error('Error:', error);
            Swal.fire('Error', 'Failed to update cart quantity', 'error');
        }
    }
    // Remove item
    document.querySelectorAll('.btn-delete').forEach(button => {
        button.addEventListener('click', async function () {
            const cartItem = this.closest('.cart-item');
            const productId = cartItem.dataset.productId;
            const runLock = window.ddLockButton || ((_, fn) => fn());
            await runLock(this, () => removeFromCart(productId, cartItem), "");
        });
    });

    // Save for later
    document.querySelectorAll('.btn-save').forEach(button => {
        button.addEventListener('click', async function () {
            const cartItem = this.closest('.cart-item');
            const productId = this.dataset.productId;
            const runLock = window.ddLockButton || ((_, fn) => fn());
            await runLock(this, () => saveForLater(productId, cartItem), "");
        });
    });

    document.getElementById('checkoutBtn').addEventListener('click', async function (e) {
        e.preventDefault();

        const hasInvalidItems = Array.from(document.querySelectorAll('.cart-item')).some(item => {
            const status = item.querySelector('.status-badge').textContent.trim();
            return status === 'Out of stock' || status === 'Discontinued';
        });

        if (hasInvalidItems) {
            Swal.fire('Error', 'Please remove out-of-stock or discontinued items before proceeding to checkout.', 'error');
            return;
        }

        const runLock = window.ddLockButton || ((_, fn) => fn());
        await runLock(this, async () => {
            try {
                const response = await fetch('/checkout', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include'
                });
                const result = await response.json();

                if (!result.success) {
                    Swal.fire({
                        icon: "error",
                        title: "Error",
                        text: result.message || 'Please remove out-of-stock or discontinued items before proceeding to checkout.',
                        showConfirmButton: "OK",
                        timer: 1500,
                        timerProgressBar: true
                    }).then(() => {
                        if (result.redirect) window.location = result.redirect;
                    });
                    return;
                }
                window.location.replace(result.redirectUrl);
            } catch (error) {
                console.error('Error validating cart:', error);
                Swal.fire('Error', 'Failed to validate cart. Please try again.', 'error');
            }
        }, "Checking out...");
    });


    async function removeFromCart(productId, cartItem, customSuccessMessage) {
        try {
            const response = await fetch("/cart/remove", {
                method: "POST",
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ productId })
            });

            const data = await response.json();
            if (data.success) {
                const itemEl = cartItem || document.querySelector(`.cart-item[data-product-id="${CSS.escape(productId)}"]`);
                if (itemEl) itemEl.remove();
                showEmptyCartIfNeeded();
                renderCartSummary(data.cart, data.coupons);
                Swal.fire({
                    icon: 'success',
                    title: customSuccessMessage ? 'Saved for Later' : 'Removed',
                    text: customSuccessMessage || data.message || 'Item removed from cart',
                    timer: 500,
                    showConfirmButton: false
                });
            } else {
                Swal.fire({
                    icon: "error", title: "Error", text: data.message || 'An error found..',
                    showConfirmButton: "OK", timer: 1500, timerProgressBar: true
                })
                .then(() => {
                    if (data.redirect) {
                        window.location = data.redirect;
                    }
                });
            }
        } catch (error) {
            console.error('Error removing item:', error);
            Swal.fire('Error', 'Failed to remove item', 'error');
        }
    }

    async function saveForLater(productId, cartItem) {
        try {
            const response = await fetch('/wishlist/add', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ productId }),
                credentials: 'include'
            });
            const data = await response.json();
            if (data.success) {
                await removeFromCart(productId, cartItem, 'Item moved to wishlist');
            } else {
                Swal.fire({
                    icon: "error", title: "Error", text: data.message || 'Invalid form validations..!',
                    showConfirmButton: "OK", timer: 1500, timerProgressBar: true
                })
                .then(() => {
                    if (data.redirect) {
                        window.location = data.redirect;
                    }
                });
            }
        } catch (error) {
            console.error('Error saving for later:', error);
            Swal.fire('Error', "Failed to remove item", 'error');
        }
    }


    // Toggle coupon dropdown
    const couponToggle = document.querySelector('.coupon-toggle');
    if (couponToggle) {
        couponToggle.addEventListener('click', () => {
            const dropdown = document.querySelector('.coupon-dropdown');
            if (dropdown) {
                dropdown.style.display = dropdown.style.display === 'block' ? 'none' : 'block';
            }
        });
    }

    // Apply coupon from dropdown (delegated so dynamically updated coupons remain clickable)
    const couponDropdown = document.querySelector('.coupon-dropdown');
    if (couponDropdown) {
        couponDropdown.addEventListener('click', async (event) => {
            const button = event.target.closest('.apply-coupon');
            if (!button) return;
            const couponCode = button.dataset.code;
            const runLock = window.ddLockButton || ((_, fn) => fn());
            await runLock(button, () => applyCoupon(couponCode), "");
        });
    }

    document.getElementById('applyPromo').addEventListener('click', async function () {
        const couponCode = document.getElementById('promoCode').value;
        const runLock = window.ddLockButton || ((_, fn) => fn());
        await runLock(this, () => applyCoupon(couponCode), "");
    });

    async function applyCoupon(couponCode) {
        try {
            const response = await fetch('/cart/apply-coupon', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ couponCode })
            });
            const data = await response.json();
            if (data.success) {
                renderCartSummary(data.cart, data.coupons);
                const dropdown = document.querySelector('.coupon-dropdown');
                if (dropdown) dropdown.style.display = 'none';
                Swal.fire({
                    icon: 'success',
                    title: 'Coupon Applied',
                    text: data.message,
                    timer: 600,
                    showConfirmButton: false
                });
            } else {
                Swal.fire({
                    icon: "error", title: "Error", text: data.message || 'Invalid form validations..!',
                    showConfirmButton: "OK", timer: 1500, timerProgressBar: true
                })
                .then(() => {
                    if (data.redirect) window.location = data.redirect;
                });
            }
        } catch (error) {
            console.error('Error applying coupon:', error);
            Swal.fire('Error', 'Failed to apply coupon', 'error');
        }
    }
});


