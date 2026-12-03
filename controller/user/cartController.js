const Cart = require("../../model/cartSchema");
const Product = require("../../model/productSchema");
const { determineStatus , generateCustomId 
        ,calculateCartTotals , calculateBestOffer} = require("../../utils/helper");
const User = require("../../model/userSchema");
const Address = require("../../model/addressModel");
const Order  = require("../../model/orderSchema");
const Wishlist = require("../../model/wishlistSchema"); 
const Wallet = require("../../model/walletSchema");
const Coupon = require("../../model/couponSchema");
const Offer = require("../../model/offerSchema");
const {State} = require("country-state-city");
const mongoose = require("mongoose");
const env = require("dotenv").config();
const Razorpay = require('razorpay');
const crypto = require("crypto");


const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
});

const getWishlistPage = async (req , res) => {

    try {
        const { isLoggedIn, userData  } = res.locals;

        if (!isLoggedIn ) {
            return res.status(401).json({ success: false, message: "Please login to manage wishlist",redirectUrl:"/signin" });
        }

        const wishlist = await Wishlist.findOne({ userId: userData._id })
            .populate({
                path: 'products.productId',
                populate: [
                    { path: "brand" },
                    { path: "category" }
                ]
            })
         

        if (!wishlist) {
            return res.render("wishlist", {
                wishlist: { products: [] }
            });
        } 

        const checkedProducts = await Promise.all(wishlist.products.map(async (item) => {
            const product = item.productId;
            if (!product || !product._id) return null;

            const status = await determineStatus(product._id);
            if (product.status !== status) {
                product.status = status;
                await product.save();
            }

            return item;
        }));
        const validProducts = checkedProducts.filter(Boolean);
        if (validProducts.length !== wishlist.products.length) {
            wishlist.products = validProducts;
            await wishlist.save();
        }

       // Prepare wishlist data for rendering
       const wishlistData = {
        products: wishlist.products
            .map(item => {
                const productData = item.productId;
                if (!productData || !productData._id) return null;

                return {
                    product: {
                        id: productData._id,
                        name: productData.productName,
                        brand: productData.brand?.brandName,
                        category: productData.category?.name,
                        salePrice: productData.salePrice,
                        regularPrice: productData.regularPrice,
                        status: productData.status,
                        quantity: productData.quantity,
                        cardImage: productData.cardImage,
                        rating: productData.rating
                    }
                };
            })
            .filter(item => item !== null) 
        };

    res.render("wishlist", { wishlist: wishlistData });

    } catch (error) {
        res.status(500).json({ 
            success: false, 
            message: "Failed to load cart page", 
            error: error.message 
        });
    }  
};

const addToWishlist = async (req , res )=>{
    const { isLoggedIn, userData, isUserBlocked } = res.locals;
    const { productId } = req.body;
    if (!isLoggedIn) {
        return res.status(401).json({ success: false, message: "Please login to add to wishlist",redirectUrl:"/signin" });
    }

    if (isUserBlocked) {
        return res.status(401).json({ success: false, message: "User is blocked and can't take actions" });
    }

    if (!productId) {
        return res.status(400).json({ success: false, message: "Product ID is required" });
    }

    try {
        const [product, existingProduct] = await Promise.all([
            Product.findById(productId)
                .populate('brand')
                .populate('category'),
            Wishlist.findOne({
                userId: userData._id,
                'products.productId': productId
            }).lean()
        ]);

        if (!product) {
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        if (existingProduct) {
            return res.status(400).json({ success: false, message: "Product is already in your wishlist" });
        }

        // Check product 
        const status = await determineStatus(product._id);
        if (status === 'Discontinued') {
            return res.status(400).json({ success: false, message: "Product is discontinued or unavailable" });
        }


        const wishlist =  await Wishlist.findOneAndUpdate(
            { userId:userData._id},
            {
                $push: {
                    products: {
                        productId :product._id,
                        addedOn:new Date()
                    }
                }
            },
            {
                upsert:true,
                new :true,
                runValidators:true  // Ensure schema validators are applied
            }
        );

        res.status(200).json({ success: true, message: "Product added to wishlist successfully" });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Failed to add product to wishlist",
            error: error.message
        });
    }
}

const removeFromWishlist = async (req, res) => {
    const { isLoggedIn, userData, isUserBlocked } = res.locals;
    const { productId } = req.body;

    if (!isLoggedIn) {
        return res.status(401).json({ success: false, message: "Please login to remove from wishlist" });
    }

    if (isUserBlocked) {
        return res.status(401).json({ success: false, message: "User is blocked and can't take actions" });
    }

    if (!productId) {
        return res.status(400).json({ success: false, message: "Product ID is required" });
    }

    try {
        const wishlist = await Wishlist.findOne({ userId: userData._id });

        if (!wishlist) {
            return res.status(404).json({ success: false, message: "Wishlist not found" });
        }

        // Find the index of the product in the wishlist
        const productIndex = wishlist.products.findIndex(item =>
            item.productId.toString() === productId.toString()
        );

        if (productIndex === -1) {
            return res.status(404).json({ success: false, message: "Product not found in wishlist" });
        }

        // Remove the product from the wishlist
        wishlist.products.splice(productIndex, 1);
        await wishlist.save();

        res.status(200).json({ success: true, message: "Product removed from wishlist successfully" });

    } catch (error) {
        res.status(500).json({
            success: false,
            message: "Failed to remove product from wishlist",
            error: error.message
        });
    }
};
const addToCart = async (req ,res) => {

    const { userData} = res.locals;
    let { productId, quantity } = req.body;

    quantity = parseInt(quantity);

    try {
        const [product, existingCart] = await Promise.all([
            Product.findById(productId)
                .populate('brand')
                .populate('category'),
            Cart.findOne({ userId: userData._id })
        ]);
        let cart = existingCart;

        if (!product) {
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        // Check product status and item discount in parallel
        const [status, totalItemDiscount] = await Promise.all([
            determineStatus(product._id),
            calculateBestOffer(product, quantity)
        ]);
        if (status === 'Discontinued') {
            return res.status(404).json({ success: false, message: "Product is discontinued or unavailable" });
        }
        if (status === 'Out of stock') {
            return res.status(400).json({ success: false, message: "Product is out of stock" });
        }

        const maxQuantity = 10;
        let existingQuantity = 0;
        let existingItemIndex = -1;

        if (cart) {
            existingItemIndex = cart.items.findIndex(item => 
                item.productId.toString() === productId.toString()
            );
            
            if (existingItemIndex !== -1) {
                existingQuantity = cart.items[existingItemIndex].quantity;
            }
        }
        const totalQuantity = existingQuantity + quantity;
        
        if (totalQuantity > product.quantity) {
            return res.status(400).json({ success: false, message: `Sorry, only ${product.quantity} items available in stock` 
            });
        } 
        if (totalQuantity > maxQuantity) {
            return res.status(400).json({ 
                success: false, 
                message: `Maximum quantity per product is ${maxQuantity}` 
            });
        }

        if(!cart) {
            const totals = await calculateCartTotals(null, product, quantity);
            cart = new Cart({
                userId:userData._id,
                items:[{
                    productId:product._id,
                    quantity:quantity,
                    price:product.salePrice,
                    totalPrice:product.salePrice * quantity,
                    totalDiscount:totalItemDiscount.amount
                }],
                subtotal: totals.subtotal,
                discount: totals.discount,
                tax: totals.tax.toFixed(2),
                shipping: totals.shipping,
                couponDiscount : totals.couponDiscount,
                totalAmount: totals.totalAmount
            });
        }else {

             // Update existing or add new one 
             if (existingItemIndex !== -1) {
                cart.items[existingItemIndex].quantity = totalQuantity;
                cart.items[existingItemIndex].totalPrice = totalQuantity * product.salePrice;
                cart.items[existingItemIndex].totalDiscount = totalItemDiscount.amount
                cart.items[existingItemIndex].discontinuedAt = null;
            } else {
                cart.items.push({
                    productId: product._id,
                    quantity: quantity,
                    price: product.salePrice,
                    totalPrice: product.salePrice * quantity,
                    totalDiscount : totalItemDiscount.amount
                });
            }

            const appliedCoupon = cart.appliedCoupon ? await Coupon.findById(cart.appliedCoupon) : null;
            const totals = await calculateCartTotals(cart, product, quantity, appliedCoupon);
            cart.subtotal = totals.subtotal;
            cart.discount = totals.discount;
            cart.tax = totals.tax.toFixed(2);
            cart.shipping = totals.shipping;
            cart.totalAmount = totals.totalAmount;
            cart.couponDiscount = totals.couponDiscount;

        } 

        await Promise.all([
            cart.save(),
            Wishlist.updateOne(
                { userId: userData._id },
                { $pull: { products: { productId: product._id } } }
            )
        ]);

        res.status(200).json({ success: true, message: "Product added to cart successfully" });
        
    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to add product to cart", error: error.message }); 
    }
} 

const getCartPage = async (req, res) => {
    const { userData } = res.locals;

    try {
        const defaultCart = { 
            items: [], subtotal: 0,  discount: 0,tax: 0,shipping: 0,totalAmount: 0,couponDiscount: 0 
        };

        let [cart, coupons] = await Promise.all([
            Cart.findOne({ userId: userData._id })
                .populate({ path: 'items.productId', populate: ["brand", "category"] })
                .populate('appliedCoupon'),
            getAvailableCoupons(userData._id)
        ]);

        if (!cart) return res.render('cart', { cart: defaultCart, coupons });

        cart = await checkCartItemStatus(cart);  
        cart = await validateCartCoupon(cart);    

        const appliedCoupon = cart.appliedCoupon
            ? (cart.appliedCoupon.code ? cart.appliedCoupon : await Coupon.findById(cart.appliedCoupon))
            : null;
        const totals = await calculateCartTotals(cart, null, null, appliedCoupon);

        cart.subtotal = totals.subtotal;
        cart.discount = totals.discount;
        cart.tax = totals.tax.toFixed(2);
        cart.shipping = totals.shipping;
        cart.couponDiscount = totals.couponDiscount
        cart.totalAmount = totals.totalAmount;
        cart.discountDetails = totals.discountDetails;

        await cart.save();
        

        const cartData = {
            items: cart.items.map(item => {
                const product = item.productId;
                const discount = totals.discountDetails.find(d => d.productId.toString() === product._id.toString()) || {};
                const effectivePrice = product.regularPrice - (discount.amount || 0 );
                
                return {
                    product: {
                        id: product._id,
                        name: product.productName,
                        brand: product.brand?.brandName,
                        category: product.category?.name,
                        salePrice: effectivePrice,
                        regularPrice: product.regularPrice,
                        status: product.status,
                        quantity: product.quantity,
                        cardImage: product.cardImage,
                        rating: product.rating,
                    },
                    isDiscontinued : !!item.discontinuedAt,
                    quantity: item.quantity,
                    totalPrice: effectivePrice * item.quantity,
                    discountType: discount.type || 'product',
                    discountPercentage: discount.amount ? Math.round((discount.amount / product.regularPrice) * 100) : 0
                };
            }),
            subtotal: cart.subtotal,
            discount: cart.discount,
            tax: cart.tax,
            shipping: cart.shipping,
            shipping: cart.shipping,
            couponDiscount : cart.couponDiscount,
            totalAmount: cart.totalAmount,
            couponCode: appliedCoupon?.code || null
        }

        res.render("cart", { cart: cartData, coupons });

    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to load cart page", error: error.message });
    }
};

async function checkCartItemStatus(cart) {
    const productIdsToFetch = cart.items
        .filter(item => item.productId && !item.productId.productName)
        .map(item => item.productId._id || item.productId);

    const fetchedProducts = productIdsToFetch.length > 0
        ? await Product.find({ _id: { $in: productIdsToFetch } })
        : [];
    const fetchedMap = new Map(fetchedProducts.map(p => [String(p._id), p]));

    const evaluated = await Promise.all(cart.items.map(async (item) => {
        const rawId = item.productId?._id || item.productId;
        const product = item.productId?.productName
            ? item.productId
            : fetchedMap.get(String(rawId));

        if (!product) {
            return { keep: false, item };
        }

        const [status, totalItemDiscount] = await Promise.all([
            determineStatus(product._id),
            calculateBestOffer(product, item.quantity)
        ]);

        if (product.status !== status) {
            product.status = status;
            await product.save();
        }

        if (status === 'Discontinued' || status === 'Out of stock') {
            item.discontinuedAt = item.discontinuedAt || new Date();
        } else if (item.discontinuedAt) {
            item.discontinuedAt = null;
        }

        if (item.quantity > product.quantity && product.quantity > 0) {
            item.quantity = product.quantity;
        }
        item.totalPrice = item.price * item.quantity;
        item.totalDiscount = totalItemDiscount.amount;

        return { keep: true, item };
    }));

    cart.items = evaluated.filter(e => e.keep).map(e => e.item);
    await cart.save();
    return cart;
}

const applyCoupon = async (req, res) => {

    const { userData, isUserBlocked } = res.locals;
    const { couponCode } = req.body;

    if (isUserBlocked) return res.status(401).json({ success: false, message: "User is blocked and can't take actions..!" });

    try {
        const [cart, coupon] = await Promise.all([
            Cart.findOne({ userId: userData._id })
                .populate('items.productId')
                .populate('appliedCoupon'),
            Coupon.findOne({ code: couponCode, status: 'Active', expireOn: { $gte: new Date() } })
        ]);

        if (!cart) return res.status(404).json({ success: false, message: "Cart not found" });

        if (cart.appliedCoupon?.code === couponCode) {
            return res.status(400).json({ success: false, message: "This coupon is already applied to your cart" });
        }

        if (!coupon) {
            return res.status(400).json({ success: false, message: "Coupon not found or expired" });
        }

        if (coupon.usersUsed.includes(userData._id)) {
            return res.status(400).json({ success: false, message: "You have already used this coupon" });
        }

        // Calculate subtotal of valid products  
        const subtotal = cart.items
            .filter(item => !item.discontinuedAt && item.productId.status !== 'Out of stock')
            .reduce((acc, item) => acc + (item.totalPrice - item.totalDiscount) , 0);

        if (subtotal < coupon.minPurchase) {
            return res.json({ success: false, message: `Minimum purchase ₹${coupon.minPurchase} required` });
        }

        const previousCouponId = cart.appliedCoupon?._id || cart.appliedCoupon;
        cart.appliedCoupon = coupon._id;
        cart.couponDiscount = 0;

        const [totals] = await Promise.all([
            calculateCartTotals(cart, null, null, coupon),
            previousCouponId
                ? Coupon.updateOne({ _id: previousCouponId }, { $pull: { usersUsed: userData._id } })
                : Promise.resolve()
        ]);

        cart.subtotal = totals.subtotal;
        cart.discount = totals.discount;
        cart.tax = totals.tax.toFixed(2);
        cart.shipping = totals.shipping;
        cart.totalAmount = totals.totalAmount;
        cart.couponDiscount = totals.couponDiscount;

        await Promise.all([
            cart.save(),
            Coupon.updateOne({ _id: coupon._id }, { $addToSet: { usersUsed: userData._id } })
        ]);
        const coupons = await getAvailableCoupons(userData._id);

        res.status(200).json({ 
            success: true, 
            message: "Coupon applied successfully", 
            cart: prepareCartData(cart, coupon),
            appliedCoupon: { code: coupon.code, couponDiscount : totals.couponDiscount },
            coupons
        });

    } catch (error) {
        res.status(500).json({ success: false, message: "Failed to apply coupon", error: error.message });
    }
};

const updateCart = async (req , res) => {
    
    try {
        const maxQuantity = 10;
        let {productId , quantity } = req.body;
        const {userData } = res.locals;

        const [product, cart] = await Promise.all([
            Product.findById(productId)
                .populate('brand')
                .populate('category'),
            Cart.findOne({ userId: userData._id })
                .populate('items.productId')
                .populate('appliedCoupon')
        ]);

        if (!product) {
            return res.status(404).json({ success: false, message: "Product not found" });
        }

        const status = await determineStatus(product._id);
        if (status === 'Discontinued') {
            return res.status(400).json({ success: false, message: "Product is discontinued or unavailable" });
        }
        if (status === 'Out of stock') {
            return res.status(400).json({ success: false, message: "Product is out of stock" });
        }

        if (!cart) {
            return res.status(404).json({ success: false, message: "Cart not found" });
        }

        const cartItemIndex = cart.items.findIndex(item => 
            (item.productId?._id || item.productId).toString() === productId.toString()
        );

        if (cartItemIndex === -1) {
            return res.status(404).json({ success: false, message: "Item not found in cart" });
        }

        let itemRemoved = false;
        if(quantity === 1){
            let currentQty = cart.items[cartItemIndex].quantity;
            if(currentQty + quantity > product.quantity ) {
                return res.status(404).json({
                    success:false,
                    message:`Sorry, only ${product.quantity} items available in stock` 
    
                })
            }else if ( currentQty + quantity > maxQuantity) {
                return res.status(400).json({ 
                    success: false, 
                    message: `Maximum quantity per product is ${maxQuantity}` 
                });
            }else {
                cart.items[cartItemIndex].quantity = currentQty + quantity; 
            }
        };

        if(quantity === -1 ){
            let currentQty = cart.items[cartItemIndex].quantity;
            const newQty = currentQty + quantity;
        
            if (newQty < 1) {
                cart.items.splice(cartItemIndex, 1); 
                itemRemoved = true;
            } else if (newQty > product.quantity) {
                cart.items[cartItemIndex].quantity = product.quantity;
            } else {
                cart.items[cartItemIndex].quantity = newQty;
            }
        }

        if (!itemRemoved && cart.items[cartItemIndex]) {
            const totalItemDiscount = await calculateBestOffer(product, cart.items[cartItemIndex].quantity);
            // Update item quantity and price
            cart.items[cartItemIndex].totalPrice = product.regularPrice * cart.items[cartItemIndex].quantity;
            cart.items[cartItemIndex].totalDiscount = totalItemDiscount.amount;

            // Clear any discontinued flag
            if (cart.items[cartItemIndex].discontinuedAt) {
                cart.items[cartItemIndex].discontinuedAt = null;
            }
        }

        await validateCartCoupon(cart);

        const appliedCoupon = cart.appliedCoupon
            ? (cart.appliedCoupon.code ? cart.appliedCoupon : await Coupon.findById(cart.appliedCoupon))
            : null;
        const totals = await calculateCartTotals(cart, null, null, appliedCoupon);
        cart.subtotal = totals.subtotal;
        cart.discount = totals.discount;
        cart.tax = totals.tax.toFixed(2);
        cart.shipping = totals.shipping; 
        cart.couponDiscount = totals.couponDiscount;
        cart.totalAmount = totals.totalAmount;

        await cart.save();
        const [, coupons] = await Promise.all([
            cart.populate([{ path: 'items.productId' }, { path: 'appliedCoupon' }]),
            getAvailableCoupons(userData._id)
        ]);
    
        const cartData = prepareCartData(cart, appliedCoupon);

        res.status(200).json({ 
            success: true, 
            message: "Cart updated successfully", 
            cart: cartData,
            coupons
        });

    } catch (error) {
        res.status(500).json({ 
            success: false, 
            message: "Failed to update cart", 
            error: error.message 
        }); 
    }
};

const validateCartCoupon = async (cart) => {
    try {
        if (!cart.appliedCoupon) return cart;
        
        const coupon = cart.appliedCoupon.minPurchase !== undefined
            ? cart.appliedCoupon
            : await Coupon.findById(cart.appliedCoupon);
        if (!coupon) {
            cart.appliedCoupon = null;
            cart.couponDiscount = 0;
            return cart;
        }
        const subtotal = cart.items
            .filter(item => !item.discontinuedAt && 
                   (typeof item.productId === 'object' ? 
                     item.productId.status !== 'Out of stock' : true))
            .reduce((acc, item) => acc + (item.totalPrice - item.totalDiscount) , 0);

        if (subtotal < coupon.minPurchase) {

            await Coupon.updateOne(
                { _id: coupon._id },
                { $pull: { usersUsed: cart.userId } }
            );
        
            cart.appliedCoupon = null;
            cart.couponDiscount = 0;
        }
        return cart;
    } catch (error) {
        return cart;
    }
};

async function getAvailableCoupons(userId) {
    return Coupon.find({
        status: 'Active',
        expireOn: { $gte: new Date() },
        $or: [{ usersUsed: { $ne: userId } }, { usersUsed: { $exists: false } }],
    }).select('code type discount minPurchase').lean();
}

function prepareCartData(cart, appliedCoupon = null) {
    const items = cart.items.map(item => {
        const productData = item.productId;
        const productId = productData?._id ? productData._id : productData;

        return {
            product: {
                id: productId,
                name: productData?.productName || '',
                status: productData?.status || 'Available'
            },
            isDiscontinued: !!item.discontinuedAt,
            quantity: item.quantity,
            totalPrice: item.totalPrice,
        };
    });

    const itemCount = items
        .filter(item => !item.isDiscontinued && item.product.status !== 'Out of stock')
        .reduce((total, item) => total + item.quantity, 0);

    return {
        items,
        itemCount,
        subtotal: Number(cart.subtotal || 0),
        discount: Number(cart.discount || 0),
        tax: Number(cart.tax || 0).toFixed(2),
        shipping: Number(cart.shipping || 0),
        couponDiscount: Number(cart.couponDiscount || 0),
        couponCode: appliedCoupon?.code || cart.appliedCoupon?.code || null,
        totalAmount: Number(cart.totalAmount || 0)
    };
}

const removeFromCart = async (req , res ,next ) => {

    let {productId } = req.body;
    const {userData , isUserBlocked} = res.locals;

    if (isUserBlocked) {
        return res.status(401).json({ success: false, message: "User is blocked and can't take actions..!" });
    }
    try {

        const cart = await Cart.findOne({ userId: userData._id })
            .populate('items.productId')
            .populate('appliedCoupon');
        if (!cart) {
            return res.status(404).json({ success: false, message: "Cart not found" });
        }
        
         // Find the item index in the cart
         const itemIndex = cart.items.findIndex(item => 
            (item.productId?._id || item.productId).toString() === productId.toString()
        );

        if (itemIndex === -1) {
            return res.status(404).json ({ success: false, message: "Item not found in cart" });
        }

        cart.items.splice(itemIndex, 1);
 
        // Recalculate cart totals
        await validateCartCoupon(cart);
        const appliedCoupon = cart.appliedCoupon
            ? (cart.appliedCoupon.code ? cart.appliedCoupon : await Coupon.findById(cart.appliedCoupon))
            : null;
        const totals = await calculateCartTotals(cart, null, null, appliedCoupon);
        
        cart.subtotal = totals.subtotal;
        cart.discount = totals.discount;
        cart.tax = totals.tax.toFixed(2);
        cart.shipping = totals.shipping;
        cart.couponDiscount = totals.couponDiscount;
        cart.totalAmount = totals.totalAmount;

        await cart.save();
        const [, coupons] = await Promise.all([
            cart.populate([{ path: 'items.productId' }, { path: 'appliedCoupon' }]),
            getAvailableCoupons(userData._id)
        ]);
        // Prepare cart data for response
        const cartData = prepareCartData(cart, appliedCoupon);

        return res.status(200).json({
            success: true,
            message: "Item removed from cart successfully",
            cart: cartData,
            coupons
        });
        
    } catch (error) {
        error.statusCode = 500;
        next(error);
    }
}

const  proceedToCheckout = async (req , res , next) => {
    const { userData} = res.locals;
    
    try {
        const cart = await Cart.findOne({ userId: userData._id })
            .populate({
                path: "items.productId",
                select: "productName productImage salePrice regularPrice isListed quantity status"
            });

            
        if (!cart || cart.length === 0) {
            return res.status(400).json({ success: false, message: "Cart is empty" });
        } 
        
        const itemChecks = await Promise.all(cart.items.map(async (item) => {
            const product = item.productId;
            if (!product) {
                return { error: "One or more products in your cart are no longer available" };
            }

            const status = await determineStatus(product._id);
            if (product.status !== status) {
                product.status = status;
                await product.save();
            }

            if (status === 'Discontinued') {
                return { error: `${product.productName} is discontinued and cannot be checked out` };
            }
            if (status === 'Out of stock') {
                return { error: `${product.productName} is out of stock ` };
            }
            if (product.quantity < item.quantity) {
                return { error: `${product.productName} has only ${product.quantity} in stock` };
            }
            return { error: null };
        }));

        const failedCheck = itemChecks.find(c => c.error);
        if (failedCheck) {
            return res.status(400).json({ success: false, message: failedCheck.error });
        }
        req.session.checkoutActive = true;
        req.session.cartId = cart._id;

        res.status(200).json({ 
            success: true, 
            message: "Moved to checkout successfully",
            checkoutData: {
                items: cart.items,
                subtotal: cart.subtotal,
                discount: cart.discount,
                tax: cart.tax,
                shipping: cart.shipping,
                totalAmount: cart.totalAmount
            },
            redirectUrl : "/checkout"
        });   
    } catch (error) {
        error.statusCode = 500;
        next(error);
    }

}
 
const getCheckoutPage = async (req, res ,next) => {
    const {userData, isLoggedIn,isUserBlocked} = res.locals;
    if (!isLoggedIn || isUserBlocked) {
        return res.status(401).redirect("/");
    }
    try {

        const [user, cart, userAddresses, wallet] = await Promise.all([
            User.findById(userData._id),
            Cart.findOne({ userId: userData._id })
                .populate({
                    path: 'items.productId',
                    select: 'productName cardImage salePrice regularPrice isListed quantity status',
                    populate: [
                        { path: "brand" },
                        { path: "category" }
                    ]
                }),
            Address.findOne({ userId: userData._id }),
            Wallet.findOne({ userId: userData._id })
        ]);

        if (!user) {
            return res.redirect("/");
        }
        
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ success: false, message: "Cart is empty" });
        }

        const addresses = userAddresses ? userAddresses.addresses : []; 
        const indianStates = State.getStatesOfCountry("IN");
        const walletBalance = wallet ? wallet.balance : 0;


        const cartItems = await Promise.all(cart.items.map(async item => {
            const product = item.productId;
            const {amount } = await calculateBestOffer(product, 1);
            const salePrice = product.regularPrice - amount;
 
            return {
                id: item._id,
                productId: product._id,
                productName: product.productName,
                cardImage: product.cardImage,
                salePrice: salePrice,
                regularPrice: product.regularPrice,
                quantity: item.quantity,
                totalPrice: salePrice * item.quantity,
                
            };
        }));

        const totalItems = cartItems.reduce((sum, item) => sum + item.quantity, 0);
        const defaultAddress = addresses.some(addr => addr.isDefault);

        res.render("checkout",{
            checkoutData : {
                states: indianStates,
                addresses,
                defaultAddress,
                cartItems,
                walletBalance,
                razorpayKeyId: process.env.RAZORPAY_KEY_ID,
                summery:{
                    totalItems,
                    subtotal:cart.subtotal,
                    discount: cart.discount,
                    couponDiscount : cart.couponDiscount,
                    tax: cart.tax,
                    shipping: cart.shipping,
                    totalAmount: cart.totalAmount
                }    
            }
        })

    } catch (error) {
        error.statusCode = 500;
        next(error);
        
    }
}

const placeOrder = async (req, res, next ) => {
    try {
        const { userData, isLoggedIn, isUserBlocked } = res.locals;

        if (!isLoggedIn || isUserBlocked) {
            return res.status(401).redirect("/");
        }

        const { addressId, paymentMethod, razorpay_payment_id, razorpay_order_id, razorpay_signature } = req.body;

        if (!addressId || !paymentMethod) {
            return res.status(400).json({ success: false, message: "Address and payment method are required" });
        }

        let paymentStatus = "Pending"

        const [user, loadedCart, userAddresses] = await Promise.all([
            User.findById(userData._id),
            Cart.findOne({ userId: userData._id }).populate({
                path: "items.productId",
                select: "productName salePrice regularPrice quantity status",
                populate: [
                    { path: "brand" },
                    { path: "category" },
                ],
            }).populate('appliedCoupon'),
            Address.findOne({ userId: userData._id })
        ]);

        if(!user ){
            return res.status(404).json({success:false , message:"User not found"});
        }

        let cart = loadedCart;

        if (!cart) {
            return res.status(400).json({ success: false, message: "Cart is empty" });
        }

        cart.items = cart.items.filter(item => !item.discontinuedAt);

        if (cart.items.length === 0) {
            return res.status(400).json({ success: false, message: "Cart is empty" });
        }

            const appliedCouponId = cart.appliedCoupon;
            const couponDiscount = cart.couponDiscount;

            const productIds = cart.items.map(item => item.productId?._id).filter(Boolean);
            const [freshProducts, statusEntries] = await Promise.all([
                Product.find({ _id: { $in: productIds } }),
                Promise.all(productIds.map(async id => [String(id), await determineStatus(id)]))
            ]);
            const freshProductMap = new Map(freshProducts.map(p => [String(p._id), p]));
            const statusMap = new Map(statusEntries);

            const statusSaves = [];
            for (const item of cart.items) {
                const product = freshProductMap.get(String(item.productId?._id));
                if (!product) {
                    return res.status(400).json({ success: false, message: "products in your cart are no longer available" });
                }
                if (product.quantity < item.quantity) {
                    return res.status(400).json({
                        success: false,
                        message: `Insufficient stock for ${product.productName}. Only ${product.quantity} units available.`,
                    });
                }

                const status = statusMap.get(String(product._id));
                if (product.status !== status) {
                    product.status = status;
                    statusSaves.push(product.save());
                }

                if (status === "Discontinued") {
                    if (statusSaves.length) await Promise.all(statusSaves);
                    return res.status(400).json({ success: false, message: `${product.productName} is discontinued and cannot be ordered` });
                }
            }
            if (statusSaves.length) await Promise.all(statusSaves);
            if (!userAddresses) {
                return res.status(404).json({ success: false, message: "No addresses found for this user" });
            }

            const selectedAddress = userAddresses.addresses.find(addr => {
                return addr._id.toString() === addressId;
            });

            if (!selectedAddress) {
                return res.status(404).json({ success: false, message: "Selected address not found" });
            };

            if(paymentMethod === "Wallet"){
                const wallet = await Wallet.findOne({userId:userData._id});
                const walletBalance = wallet ? wallet.balance : 0 ;

                if(walletBalance < cart.totalAmount ){
                    return res.status(404).json({ success: false, message: "Insufficient wallet balance to complete the order" });
                }

                wallet.balance -= cart.totalAmount;
                wallet.transactions.push({
                    amount:-cart.totalAmount,
                    type:"Debit",
                    method:"OrderPayment",
                    status:"Completed",
                    description:`Payment for order ${generateCustomId("ORD")}`,
                    date:Date.now()
                });
                wallet.lastUpdated = Date.now();
                await wallet.save();

                paymentStatus = "Paid";
            }else if (paymentMethod === "Online"){
                if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
                    return res.status(400).json({ success: false, message: "Razorpay payment details are required" });
                };

                const generatedSignature = crypto
                    .createHmac('sha256',process.env.RAZORPAY_KEY_SECRET)
                    .update(razorpay_order_id + '|' + razorpay_payment_id)
                    .digest('hex');

                    paymentStatus = generatedSignature === razorpay_signature ? "Paid" : "Failed";

                    if (paymentStatus === "Failed") {
                        return res.status(400).json({ success: false, message: "Payment verification failed" });
                    }

                    const pendingRzp = req.session.pendingRazorpayOrder;
                    if (pendingRzp?.orderId === razorpay_order_id) {
                        const expectedPaise = Math.round(Number(cart.totalAmount) * 100);
                        if (pendingRzp.amountInPaise !== expectedPaise) {
                            return res.status(400).json({
                                success: false,
                                message: "Order total changed during payment. Please try again."
                            });
                        }
                        delete req.session.pendingRazorpayOrder;
                    }
            }else if (paymentMethod === "COD") {
                paymentStatus = "Pending";
            };
            

            const orderedItems = await Promise.all(cart.items.map(async item => {
                const offerDiscount = await calculateBestOffer(item.productId, 1);
                const salePrice = item.productId.regularPrice - offerDiscount.amount ;

                return {
                  product: item.productId._id,
                  quantity: item.quantity,
                  price: salePrice,
                  totalAmount:salePrice * item.quantity 
                };
            }));

            const newOrder = new Order({
                userId:user._id,
                orderId:generateCustomId("ORD"),
                orderedItems,
                totalPrice:cart.subtotal,
                discount:cart.discount,
                tax:cart.tax,
                shipping:cart.shipping,
                couponDiscount : couponDiscount,
                finalAmount:cart.totalAmount,
                address :selectedAddress,
                paymentMethod,
                invoiceDate:Date.now(),
                status:paymentStatus === "Paid" ? "Processing" : "Pending",
                paymentStatus,
                appliedCoupon : appliedCouponId,
                couponApplied: appliedCouponId ? true : false,
                razorpay_payment_id: paymentMethod === 'Online' ? razorpay_payment_id : undefined,
                razorpay_order_id: paymentMethod === 'Online' ? razorpay_order_id : undefined,
            })

            await Promise.all([
                newOrder.save(),
                Cart.findOneAndUpdate(
                    { userId: userData._id },
                    { $set: { items: [], subtotal: 0, discount: 0, tax: 0, shipping: 0, couponDiscount: 0, totalAmount: 0, appliedCoupon: null } }
                ),
                ...cart.items.map(item =>
                    Product.updateOne(
                        { _id: item.productId._id },
                        { $inc: { quantity: -item.quantity } }
                    )
                )
            ]);

            req.session.orderId = newOrder.orderId

            return res.status(200).json({
                success:true,
                message:"Order placed Successfully",
                orderId:newOrder.orderId
            })

    } catch (error) {
        error.statusCode = 500;
        next(error);
    }
};

const createRazorpayOrder = async (req, res) => {
    try {
        const { userData } = res.locals;
        const { amount } = req.body;

        if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
            return res.status(500).json({
                success: false,
                message: "Payment service is not configured"
            });
        }

        const cart = await Cart.findOne({ userId: userData._id })
            .populate("items.productId", "productName quantity")
            .lean();

        const activeItems = (cart?.items || []).filter(item => !item.discontinuedAt);
        const authoritativeTotal = cart && activeItems.length > 0
            ? Number(cart.totalAmount)
            : Number(amount);

        if (!Number.isFinite(authoritativeTotal) || authoritativeTotal < 1) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid order amount (minimum ₹1)"
            });
        }

        for (const item of activeItems) {
            const product = item.productId;
            if (!product) {
                return res.status(400).json({
                    success: false,
                    message: "Some products in your cart are no longer available"
                });
            }
            if (product.quantity < item.quantity) {
                return res.status(400).json({
                    success: false,
                    message: `Insufficient stock for ${product.productName}. Only ${product.quantity} units available.`
                });
            }
        }

        const amountInPaise = Math.round(authoritativeTotal * 100);
        const user = userData;

        const receiptId = `order_${Date.now()}`;
        const options = {
            amount: amountInPaise,
            currency: "INR",
            receipt: receiptId,
            notes: {
                userId: user._id.toString(),
                email: user.email,
                purpose: "Order Payment"
            }
        };

        const order = await razorpay.orders.create(options);

        req.session.pendingRazorpayOrder = {
            orderId: order.id,
            amountInPaise: Number(order.amount)
        };

        const transactionId = "ORD" + Date.now() + crypto.randomBytes(3).toString('hex');

        return res.status(200).json({
            success: true,
            message: "Order created successfully",
            order: {
                id: order.id,
                amount: Number(order.amount),
                amountInRupees: Number(order.amount) / 100,
                currency: order.currency,
                receipt: order.receipt
            },
            key_id: process.env.RAZORPAY_KEY_ID,
            transactionId: transactionId,
            user: {
                name: user.username || "Customer",
                email: user.email || "customer@example.com",
                contact: user.phone || ""
            },
            checkoutData: {
                razorpayKeyId: process.env.RAZORPAY_KEY_ID
            }
        });
    } catch (error) {
        const statusCode = error?.statusCode && Number.isInteger(error.statusCode) ? error.statusCode : 500;
        const message = error?.error?.description || error?.message || "Failed to initiate payment";
        return res.status(statusCode).json({
            success: false,
            message
        });
    }
};

const getOrderFailurePage = async (req, res , next) => {
    try {
        const { totalAmount, addressId, error_description } = req.query;

        if (!totalAmount || !addressId) {
            return res.redirect('/checkout'); 
        }
 
        const wallet = await Wallet.findOne({ userId: res.locals.userData._id });
        const walletBalance = wallet ? wallet.balance : 0;

        res.render('orderFailure', {
            totalAmount: parseFloat(totalAmount),
            addressId,
            error_description: error_description || 'Payment failed',
            walletBalance,
            currentDate: new Date().toLocaleDateString()
        });
    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

const retryPayment = async (req, res , next) => {
    try {
        const { addressId, paymentMethod, totalAmount } = req.body;

        if (!addressId || !paymentMethod || !totalAmount) {
            return res.status(400).json({ success: false, message: "Address, payment method, and total amount are required" });
        }

        // Reuse the placeOrder logic
        req.body.razorpay_payment_id = req.body.razorpay_payment_id || undefined;
        req.body.razorpay_order_id = req.body.razorpay_order_id || undefined;
        req.body.razorpay_signature = req.body.razorpay_signature || undefined;

        return await placeOrder(req, res);
    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

module.exports = {
    addToCart,
    getCartPage,
    applyCoupon,
    updateCart,
    removeFromCart,
    retryPayment,
    getOrderFailurePage,
    proceedToCheckout, 
    getCheckoutPage,
    placeOrder,
    createRazorpayOrder,
    getWishlistPage,
    addToWishlist,
    removeFromWishlist
};
 