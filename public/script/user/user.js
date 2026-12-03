// Add or remove wishlist item with double-click lock
async function toggleWishlist(productId, button, event) {
    event.preventDefault();
    event.stopPropagation();

    const icon = button.querySelector("i");
    const isInWishlist = icon ? icon.classList.contains("fas") : false;
    const runLock = window.ddLockButton || ((_, fn) => fn());

    try {
        const result = await runLock(button, async () => {
            const endpoint = isInWishlist ? "/wishlist/remove" : "/wishlist/add";
            const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ productId })
            });
            return response.json();
        }, "");

        if (!result) return; // Locked duplicate click

        const currentIcon = button.querySelector("i");
        if (result.success) {
            if (isInWishlist) {
                if (currentIcon) {
                    currentIcon.classList.remove("fas", "text-danger");
                    currentIcon.classList.add("far");
                }
                button.classList.remove("always-visible");
                Swal.fire({
                    icon: 'success',
                    title: 'Removed',
                    text: 'Product removed from wishlist!',
                    timer: 1200,
                    showConfirmButton: false
                });
            } else {
                if (currentIcon) {
                    currentIcon.classList.remove("far");
                    currentIcon.classList.add("fas", "text-danger");
                }
                button.classList.add("always-visible");
                Swal.fire({
                    icon: 'success',
                    title: 'Added',
                    text: 'Product added to wishlist!',
                    timer: 1200,
                    showConfirmButton: false
                });
            }
        } else if (result.redirect) {
            Swal.fire({
                icon: 'warning',
                title: 'Authentication Required',
                text: 'Please sign in to manage your wishlist.',
                timer: 1500,
                showConfirmButton: false
            }).then(() => {
                window.location.href = result.redirect;
            });
        } else {
            Swal.fire({
                icon: 'error',
                title: 'Error',
                text: result.message || (isInWishlist ? 'Failed to remove from wishlist' : 'Failed to add to wishlist'),
                timer: 1500,
                showConfirmButton: true
            });
        }
    } catch (error) {
        console.error('Error:', error);
        Swal.fire({
            icon: 'error',
            title: 'Error',
            text: 'An error occurred. Please try again.',
            timer: 1500,
            showConfirmButton: false
        });
    }
}
