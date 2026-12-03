const mongoose = require("mongoose");
const User = require('../../model/userSchema');
const Product = require("../../model/productSchema"); 
const Category = require("../../model/categorySchema"); 
const Brand = require("../../model/brandSchema"); 
const {determineStatus ,getSpecialOffer , calculateBestOffer} = require("../../utils/helper");
const Wishlist = require("../../model/wishlistSchema");
const Review = require("../../model/reviewSchema");
const Order =  require("../../model/orderSchema");
const Offer = require("../../model/offerSchema");
const { ObjectId } = require('mongoose').Types;
const { validateReviewForm } = require("../../utils/validation");            

const loadHome = async (req , res) => {
    try {
        const { isLoggedIn, userData, isUserBlocked } = res.locals;

        const now = new Date();
        const [
            rawNewArrivals,
            rawOffers,
            rawTopProducts,
            categories,
            brands,
            wishlist,
            activeOffers
        ] = await Promise.all([
            Product.find({
                isDeleted: false,
                isListed: true
            })
                .populate({ path: "category", match: { isListed: true }, select: "name categoryOffer" })
                .populate({ path: "brand", match: { isListed: true }, select: "brandName brandOffer" })
                .sort({ createdAt: -1 })
                .limit(12)
                .lean(),
            Product.find({
                isDeleted: false,
                isListed: true,
                productOffer: { $gt: 0 }
            })
                .populate({ path: "category", match: { isListed: true }, select: "name categoryOffer" })
                .populate({ path: "brand", match: { isListed: true }, select: "brandName brandOffer" })
                .limit(8)
                .lean(),
            Product.find({
                isDeleted: false,
                isListed: true
            })
                .populate({ path: "category", match: { isListed: true }, select: "name categoryOffer" })
                .populate({ path: "brand", match: { isListed: true }, select: "brandName brandOffer" })
                .sort({ "ratingsSummary.averageRating": -1 })
                .limit(10)
                .lean(),
            Category.find({ isDeleted: false, isListed: true })
                .select("name description image categoryOffer")
                .sort({ createdAt: 1 })
                .lean(),
            Brand.find({ isDeleted: false, isListed: true })
                .select("brandName image brandOffer")
                .sort({ createdAt: 1 })
                .lean(),
            isLoggedIn ? Wishlist.findOne({ userId: userData._id }).lean() : Promise.resolve(null),
            Offer.find({
                status: "Active",
                startDate: { $lte: now },
                endDate: { $gte: now }
            }).lean()
        ]);

        const offer = activeOffers[0] || null;
        const [newArrivals, offers, topProducts] = await Promise.all([
            mapProductDetails(rawNewArrivals.filter(pr => pr.category && pr.brand).slice(0, 8), activeOffers),
            mapProductDetails(rawOffers.filter(off => off.category && off.brand), activeOffers),
            mapProductDetails(rawTopProducts.filter(top => top.category && top.brand).slice(0, 8), activeOffers)
        ]);
        const products = newArrivals;

        res.setHeader('Cache-Control', 'no-store');
        res.render("home", {
            products,
            newArrivals,
            offers,
            topProducts,
            categories,
            brands,
            user: userData,
            isLoggedIn,
            showBlockedNotification: isUserBlocked,
            wishlist,
            offer,
            endDate: offer?.endDate?.toISOString()
        });
    } catch (error) {
        console.error("Home page not loading:", error);
        res.status(500).render("errorPage");
    }
};

const mapProductDetails = async (products, preloadedOffers = null) => {
    if (!products || products.length === 0) return [];

    let activeOffers = preloadedOffers;
    if (!activeOffers) {
        const now = new Date();
        activeOffers = await Offer.find({
            status: 'Active',
            startDate: { $lte: now },
            endDate: { $gte: now }
        }).lean();
    }

    return products.map(product => {
        const regularPrice = Number(product.regularPrice) || 0;
        const salePrice = Number(product.salePrice) || 0;
        const productDiscount = Math.max(regularPrice - salePrice, 0);
        const categoryDiscount = product.category?.categoryOffer
            ? (regularPrice * product.category.categoryOffer) / 100
            : 0;
        const brandDiscount = product.brand?.brandOffer
            ? (regularPrice * product.brand.brandOffer) / 100
            : 0;

        const pid = String(product._id);
        const bid = product.brand?._id ? String(product.brand._id) : (product.brand ? String(product.brand) : '');
        const cid = product.category?._id ? String(product.category._id) : (product.category ? String(product.category) : '');
        const maxSpecialCap = regularPrice * 0.5;

        let specialDiscount = 0;
        for (const off of activeOffers) {
            const matches =
                (off.appliedOn === 'product' && Array.isArray(off.products) && off.products.some(id => String(id) === pid)) ||
                (off.appliedOn === 'brand' && Array.isArray(off.brands) && off.brands.some(id => String(id) === bid)) ||
                (off.appliedOn === 'category' && Array.isArray(off.categories) && off.categories.some(id => String(id) === cid));
            if (!matches) continue;
            const rawDisc = off.type === 'Percentage' ? (regularPrice * off.discount) / 100 : off.discount;
            specialDiscount = Math.max(specialDiscount, Math.min(rawDisc, maxSpecialCap));
        }

        const bestAmount = Math.max(productDiscount, categoryDiscount, brandDiscount, specialDiscount);
        const finalPrice = Math.max(regularPrice - bestAmount, 0);

        return {
            _id: product._id,
            productName: product.productName,
            description: product.description,
            category: product.category,
            brand: product.brand,
            rating: product.ratingsSummary?.averageRating || 0,
            salePrice: finalPrice,
            regularPrice,
            cardImage: product.cardImage,
            status: ["Available", "out of stock"].includes(product.status),
        };
    });
};

const buildProductsFilter = async ({ search, sort, category, priceMin, priceMax, brand, page = 1, limit = 8 }) => {
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 9, 1), 48);
    const requestedPage = Math.max(parseInt(page, 10) || 1, 1);

    const [listedCategories, listedBrands] = await Promise.all([
        Category.find({ isListed: true, isDeleted: false }).select('_id name').lean(),
        Brand.find({ isListed: true, isDeleted: false }).select('_id brandName').lean()
    ]);

    const query = {
        isDeleted: false,
        isListed: true,
    };

    if (search && search.trim()) {
        query.$or = [
            { productName: { $regex: search.trim(), $options: "i" } }
        ];
    }

    if (category) {
        const categories = (Array.isArray(category) ? category : [category]).filter(Boolean);
        if (categories.length > 0) {
            const catRegexes = categories.map(c => new RegExp(`^${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
            const matchedCats = listedCategories.filter(cat => catRegexes.some(rx => rx.test(cat.name)));
            query.category = { $in: matchedCats.map(cat => cat._id) };
        } else {
            query.category = { $in: listedCategories.map(cat => cat._id) };
        }
    } else {
        query.category = { $in: listedCategories.map(cat => cat._id) };
    }

    if (priceMin || priceMax) {
        query.salePrice = {};
        if (priceMin) query.salePrice.$gte = Number(priceMin);
        if (priceMax) query.salePrice.$lte = Number(priceMax);
    }

    if (brand) {
        const brands = (Array.isArray(brand) ? brand : [brand]).filter(Boolean);
        if (brands.length > 0) {
            const brandRegexes = brands.map(b => new RegExp(`^${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
            const matchedBrands = listedBrands.filter(br => brandRegexes.some(rx => rx.test(br.brandName)));
            query.brand = { $in: matchedBrands.map(br => br._id) };
        } else {
            query.brand = { $in: listedBrands.map(br => br._id) };
        }
    } else {
        query.brand = { $in: listedBrands.map(br => br._id) };
    }

    let sortOption = {};
    switch (sort) {
        case "price-low-to-high": sortOption = { salePrice: 1, _id: 1 }; break;
        case "price-high-to-low": sortOption = { salePrice: -1, _id: -1 }; break;
        case "title-asc": sortOption = { productName: 1, _id: 1 }; break;
        case "title-desc": sortOption = { productName: -1, _id: -1 }; break;
        case "rating": sortOption = { "ratingsSummary.averageRating": -1, _id: -1 }; break;
        case "new-arrivals": sortOption = { createdAt: -1, _id: -1 }; break;
        default: sortOption = { createdAt: -1, _id: -1 };
    }

    const totalProducts = await Product.countDocuments(query);
    const totalPages = Math.max(Math.ceil(totalProducts / safeLimit), 1);
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * safeLimit;

    const rawProducts = await Product.find(query)
        .populate({
            path: "category",
            select: "name categoryOffer"
        })
        .populate({
            path: "brand",
            select: "brandName brandOffer"
        })
        .sort(sortOption)
        .skip(skip)
        .limit(safeLimit)
        .lean();

    const products = await mapProductDetails(rawProducts);
    return {
        products,
        pagination: {
            currentPage,
            totalPages,
            totalProducts,
            limit: safeLimit
        }
    };
};

const getCategoriesApi = async (req, res) => {
    try {
        const categories = await Category.find({ isDeleted: false, isListed: true })
            .select("name description image categoryOffer")
            .sort({ createdAt: 1 })
            .lean();
        res.json({ success: true, categories });
    } catch (error) {
        console.error("Error fetching categories API:", error);
        res.status(500).json({ success: false, message: "Failed to load categories" });
    }
};

const getBrandsApi = async (req, res) => {
    try {
        const brands = await Brand.find({ isDeleted: false, isListed: true })
            .select("brandName image brandOffer")
            .sort({ createdAt: 1 })
            .lean();
        res.json({ success: true, brands });
    } catch (error) {
        console.error("Error fetching brands API:", error);
        res.status(500).json({ success: false, message: "Failed to load brands" });
    }
};

const getNewArrivalsApi = async (req, res) => {
    try {
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 8, 1), 24);
        const raw = await Product.find({ isDeleted: false, isListed: true })
            .populate({ path: "category", match: { isListed: true, isDeleted: false }, select: "name" })
            .populate({ path: "brand", match: { isListed: true, isDeleted: false }, select: "brandName" })
            .sort({ createdAt: -1 })
            .limit(limit + 4)
            .lean();

        const products = await mapProductDetails(raw.filter(pr => pr.category && pr.brand).slice(0, limit));
        res.json({ success: true, products });
    } catch (error) {
        console.error("Error fetching new arrivals API:", error);
        res.status(500).json({ success: false, message: "Failed to load new arrivals" });
    }
};

const getProductsApi = async (req, res) => {
    try {
        const { isLoggedIn, userData } = res.locals;
        const { search, sort, category, priceMin, priceMax, brand, page = 1, limit = 8 } = req.query;

        const [result, wishlist] = await Promise.all([
            buildProductsFilter({ search, sort, category, priceMin, priceMax, brand, page, limit }),
            isLoggedIn ? Wishlist.findOne({ userId: userData._id }).select("products.productId").lean() : Promise.resolve(null)
        ]);

        const wishlistIds = wishlist ? wishlist.products.map(item => item.productId.toString()) : [];
        res.json({
            success: true,
            products: result.products,
            total: result.pagination.totalProducts,
            pagination: result.pagination,
            wishlistIds
        });
    } catch (error) {
        console.error("Error fetching products API:", error);
        res.status(500).json({ success: false, message: "Failed to filter products" });
    }
};

const getProducts = async (req, res) => {
    try {
        const { isLoggedIn, userData, isUserBlocked } = res.locals;
        const { search, sort, category, priceMin, priceMax, brand, page = 1, limit = 8 } = req.query;

        const [priceStats, allCategories, allBrands, filterResult, wishlist] = await Promise.all([
            Product.aggregate([
                { $match: { isDeleted: false, isListed: true } },
                { $group: { _id: null, minPrice: { $min: "$salePrice" }, maxPrice: { $max: "$salePrice" } } }
            ]),
            Category.find({ isDeleted: false, isListed: true }).select("name").lean(),
            Brand.find({ isDeleted: false, isListed: true }).select("brandName").lean(),
            buildProductsFilter({ search, sort, category, priceMin, priceMax, brand, page, limit }),
            isLoggedIn ? Wishlist.findOne({ userId: userData._id }).lean() : Promise.resolve(null)
        ]);

        const dbMinPrice = priceStats.length > 0 ? priceStats[0].minPrice : 0;
        const dbMaxPrice = priceStats.length > 0 ? priceStats[0].maxPrice : 999999;

        let filterQueryParts = [];
        if (category) {
            const categories = Array.isArray(category) ? category : [category];
            categories.forEach(cat => filterQueryParts.push(`category=${encodeURIComponent(cat)}`));
        }
        if (brand) {
            const brands = Array.isArray(brand) ? brand : [brand];
            brands.forEach(br => filterQueryParts.push(`brand=${encodeURIComponent(br)}`));
        }
        if (priceMin) filterQueryParts.push(`priceMin=${priceMin}`);
        if (priceMax) filterQueryParts.push(`priceMax=${priceMax}`);
        const filterQuery = filterQueryParts.length > 0 ? `&${filterQueryParts.join('&')}` : '';

        const renderData = {
            products: filterResult.products,
            pagination: filterResult.pagination,
            categories: (allCategories || []).map(cat => cat.name),
            brands: (allBrands || []).map(br => br.brandName),
            searchQuery: search || "",
            sortOption: sort || "",
            selectedCategories: category ? (Array.isArray(category) ? category : [category]) : [],
            selectedBrands: brand ? (Array.isArray(brand) ? brand : [brand]) : [],
            priceMin: priceMin || dbMinPrice,
            priceMax: priceMax || dbMaxPrice,
            dbMinPrice,
            dbMaxPrice,
            filterQuery,
            isLoggedIn,
            user: userData,
            showBlockedNotification: isUserBlocked,
            wishlist
        };

        res.render("products", renderData);
    } catch (error) {
        console.error("Error fetching products:", error);
      
        const errorData = {
            products: [],
            pagination: { currentPage: 1, totalPages: 1, totalProducts: 0, limit: 8 },
            categories: [],
            brands: [],
            searchQuery: "",
            sortOption: "",
            selectedCategories: [],
            selectedBrands: [],
            priceMin: 0,
            priceMax: 999999,
            dbMinPrice: 0,
            dbMaxPrice: 999999,
            filterQuery: "",
            error: "An error occurred while fetching products. Please try again.",
            isLoggedIn: res.locals.isLoggedIn,
            user: res.locals.userData,
            showBlockedNotification: res.locals.isUserBlocked
        };
        res.status(500).render("products", errorData);
    }
};
  
const getProductDetails = async (req, res, next) => {
    try {
        const { userData, isLoggedIn, isUserBlocked } = res.locals;
        const { productId } = req.params;
        const currentUrl = req.originalUrl;

        if (!mongoose.Types.ObjectId.isValid(productId)) {
            const notFoundError = new Error("Product not found.");
            notFoundError.statusCode = 404;
            return next(notFoundError);
        }

        const product = await Product.findById(productId)
            .populate('category', 'name isListed categoryOffer')
            .populate('brand', 'brandName isListed brandOffer')
            .lean();

        if (!product || product.isDeleted || !product.isListed) {
            const notFoundError = new Error("This product could not be found.");
            notFoundError.statusCode = 404;
            return next(notFoundError);
        }

        const [status, specialOffers, bestOffer, rawRelatedProducts] = await Promise.all([
            determineStatus(productId),
            getSpecialOffer(product),
            calculateBestOffer(product, 1),
            product.category?._id
                ? Product.find({
                    category: product.category._id,
                    _id: { $ne: productId },
                    isDeleted: false,
                    isListed: true
                })
                    .populate('category', 'name isListed')
                    .populate('brand', 'brandName isListed')
                    .lean()
                : Promise.resolve([])
        ]);

        product.status = status;

        if (status === 'Discontinued') {
            return res.redirect('/products');
        }

        // Calculate all available discounts
        const productDiscount = Math.max((product.regularPrice - product.salePrice), 0);
        const categoryDiscount = product.category?.categoryOffer
            ? (product.regularPrice * product.category.categoryOffer) / 100
            : 0;
        const brandDiscount = product.brand?.brandOffer
            ? (product.regularPrice * product.brand.brandOffer) / 100
            : 0;

        const availableOffers = [];

        if (productDiscount > 0) {
            availableOffers.push({
                type: 'product',
                name: 'Product Discount',
                discount: productDiscount,
                discountPercentage: Math.round((productDiscount / product.regularPrice) * 100),
                description: `${Math.round((productDiscount / product.regularPrice) * 100)}% off on ${product.productName}`
            });
        }

        if (categoryDiscount > 0) {
            availableOffers.push({
                type: 'category',
                name: `${product.category.name} Category Offer`,
                discount: categoryDiscount,
                discountPercentage: product.category.categoryOffer,
                description: `${product.category.categoryOffer}% off on all ${product.category.name} products`
            });
        }

        if (brandDiscount > 0) {
            availableOffers.push({
                type: 'brand',
                name: `${product.brand.brandName} Brand Offer`,
                discount: brandDiscount,
                discountPercentage: product.brand.brandOffer,
                description: `${product.brand.brandOffer}% off on all ${product.brand.brandName} products`
            });
        }

        for (const special of specialOffers) {
            if (special.discount > 0) {
                availableOffers.push({
                    type: special.appliedOn,
                    name: special.offerName,
                    discount: special.discount,
                    description: `Special offer: ${special.description}`,
                    endDate: special.endDate,
                    isSpecial: true
                });
            }
        }

        const finalPrice = product.regularPrice - bestOffer.amount;
        const ratingsSummary = calculateRatingPercentages(product.ratingsSummary);

        const filteredRelated = rawRelatedProducts
            .filter(pr => pr?.category?.isListed && pr?.brand?.isListed)
            .slice(0, 7);
        const relatedProducts = await mapProductDetails(filteredRelated);

        res.render('product-details', {
            product,
            relatedProducts,
            title: product.productName,
            isLoggedIn: isLoggedIn,
            user: userData,
            showBlockedNotification: isUserBlocked,
            availableOffers,
            ratingsSummary,
            bestOffer,
            finalPrice,
            currentUrl: currentUrl
        });

    } catch (error) {
        error.statusCode = error.statusCode || 500;
        next(error);
    }
};

const getProductReviews = async (req, res) =>{
    try {
            const { productId } = req.params;
            const {userData} = res.locals;
            const { page = 1, limit = 5, type = 'recent' } = req.query;
            
            const skip = (parseInt(page) - 1) * parseInt(limit);
        
            let query = {};
            switch (type) {    
                case 'recent':
                    query = { createdAt: -1 };
                    break;
                case 'highlyRated':
                    query = { rating: -1, createdAt: -1 };
                    break;
                case 'lowestRated':
                    query = { rating: 1, createdAt: -1 };
                    break;
                default:
                    query = { createdAt: -1 };
            }
            
            const totalReviews = await Review.countDocuments({ productId: productId });
                  
            const reviews = await Review.find({ 
                productId: productId
            })
            .populate('userId', 'username profileImage _id') 
            .sort(query)   
            .skip(skip)
            .limit(parseInt(limit))    
            .lean();  


            // Transform results for frontend
            const formattedReviews = reviews.map(review => {
                return {
                    _id: review._id,
                    rating: review.rating,
                    title: review.title,
                    feedback: review.feedback,
                    verifiedPurchase: review.verifiedPurchase,
                    votedUsers: review.votedUsers || [],
                    createdAt: review.createdAt,
                    user: review.userId ? {
                        _id: review.userId._id,
                        username: review.userId.username,
                        profileImage: review.userId.profileImage
                    } : null
                };
            });
            
            // Calculate if there are more reviews to load
            const hasMore = totalReviews > skip + formattedReviews.length;

            const product = await Product.findById(productId);
            const ratingsSummary = calculateRatingPercentages(product.ratingsSummary);
         
            return res.json({      
                success: true,
                reviews: formattedReviews,
                hasMore,
                user:userData,
                ratingsSummary,
                total: totalReviews,
                page: parseInt(page),
                limit: parseInt(limit)
            });
          

    } catch (error) {
      console.error('Error fetching product reviews:', error);
        return res.status(500).json({ success: false, message: 'Server error fetching reviews' });
    }
};


function calculateRatingPercentages(ratingsSummary) {
    const total = ratingsSummary.totalReviews || 0;
    const counts = ratingsSummary.ratingCounts || {};
    
    const count = {};
    const percentage = {};

    for (let i = 1; i <= 5; i++) {
        const ratingStr = i.toString();
        const ratingCount = counts[ratingStr] || 0;
        count[ratingStr] = ratingCount;
        percentage[ratingStr] = total === 0 ? 0 : (ratingCount / total) * 100;
    }
   return { count, percentage } 
};
      
// Helper function 
const updateProductRatingSummary = async (productId) => {
    const reviews = await Review.find({ productId });

    if (reviews.length === 0) {
        await Product.findByIdAndUpdate(productId, {
            ratingsSummary: {
                averageRating: 0,
                totalReviews: 0,
                ratingCounts: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }
            }
        });
        return;
    }

    const ratingCounts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let ratingSum = 0;

    reviews.forEach(review => {
        ratingCounts[review.rating]++;
        ratingSum += review.rating;
    });

    const averageRating = ratingSum / reviews.length;

    await Product.findByIdAndUpdate(productId, {
        ratingsSummary: {
            averageRating: parseFloat(averageRating.toFixed(1)),
            totalReviews: reviews.length,
            ratingCounts
        }
    });
};

const getEligibleOrderForReview = async (userId, productId, orderId = null) => {
    try {
        const productObjectId = mongoose.Types.ObjectId.isValid(productId)
            ? new mongoose.Types.ObjectId(productId)
            : productId;

        const query = {
            userId,
            status: { $in: ["Delivered", "Return Request", "Returned", "Partially Returned"] },
            "orderedItems.product": productObjectId
        };

        if (orderId) {
            if (mongoose.Types.ObjectId.isValid(orderId)) {
                query._id = new mongoose.Types.ObjectId(orderId);
            } else {
                query.orderId = orderId;
            }
        }

        return await Order.findOne(query).select('_id orderId status').lean();
    } catch (error) {
        console.error("Error checking user purchase:", error);
        return null;
    }
};

const hasUserPurchasedProductForReview = async (userId, productId) => {
    const order = await getEligibleOrderForReview(userId, productId);
    return !!order;
};

const addReview = async (req, res) => {
    try {
        const { productId } = req.params;
        const { userData } = res.locals;

        if (!userData) {
            return res.status(401).json({ success: false, message: "Please sign in to add a review.", redirectUrl: "/signin" });
        }

        const errors = validateReviewForm(req.body);
        if (errors) {
            return res.status(400).json({ success: false, errors });
        }

        const requestedOrderId = req.body.orderId || null;
        let eligibleOrder = null;

        if (requestedOrderId) {
            eligibleOrder = await getEligibleOrderForReview(userData._id, productId, requestedOrderId);
            if (!eligibleOrder) {
                return res.status(403).json({
                    success: false,
                    message: 'Only customers with a delivered order for this product can submit a review.'
                });
            }

            const existingReview = await Review.findOne({
                userId: userData._id,
                productId,
                orderId: eligibleOrder._id
            }).lean();

            if (existingReview) {
                return res.status(400).json({
                    success: false,
                    message: 'You have already reviewed this product for this order. You can edit your existing review instead.'
                });
            }
        } else {
            const productObjectId = mongoose.Types.ObjectId.isValid(productId)
                ? new mongoose.Types.ObjectId(productId)
                : productId;

            const [eligibleOrders, userProductReviews] = await Promise.all([
                Order.find({
                    userId: userData._id,
                    status: { $in: ["Delivered", "Return Request", "Returned", "Partially Returned"] },
                    "orderedItems.product": productObjectId
                }).select('_id orderId status').sort({ createdAt: -1 }).lean(),
                Review.find({ userId: userData._id, productId }).select('orderId').lean()
            ]);

            if (!eligibleOrders.length) {
                return res.status(403).json({
                    success: false,
                    message: 'Only customers with a delivered order for this product can submit a review.'
                });
            }

            const reviewedOrderIds = new Set(userProductReviews.map(r => r.orderId ? String(r.orderId) : null).filter(Boolean));
            const hasUnlinkedLegacyReview = userProductReviews.some(r => !r.orderId);

            eligibleOrder = eligibleOrders.find(o => !reviewedOrderIds.has(String(o._id))) || null;
            if (!eligibleOrder || (hasUnlinkedLegacyReview && userProductReviews.length >= eligibleOrders.length)) {
                return res.status(400).json({
                    success: false,
                    message: 'You have already reviewed all your delivered orders for this product. You can edit an existing review instead.'
                });
            }
        }

        const newReview = new Review({
            userId: userData._id,
            productId,
            orderId: eligibleOrder._id,
            rating: Number(req.body.rating),
            title: req.body.reviewTitle,
            feedback: req.body.reviewText,
            verifiedPurchase: true
        });

        try {
            await newReview.save();
        } catch (saveErr) {
            if (saveErr?.code === 11000 && saveErr?.keyPattern && !saveErr.keyPattern.orderId) {
                await Review.collection.dropIndex('userId_1_productId_1').catch(() => {});
                await Review.syncIndexes();
                await newReview.save();
            } else {
                throw saveErr;
            }
        }
        await updateProductRatingSummary(productId);

        return res.status(201).json({
            success: true,
            message: 'Review submitted successfully',
            review: newReview
        });

    } catch (error) {
        console.error('Error creating review:', error);
        return res.status(500).json({ success: false, message: 'Error submitting review' });
    }
};

const deleteProductReview = async (req , res) => {
    try {

        const { reviewId } = req.params;
        const {userData} = res.locals;

        if(!userData ) {
            return res.status(404).json({ success: false, message:"Pls sign in to add review..",redirectUrl:"/signin"});   
        };

        const review = await Review.findById(reviewId);
        if(!review) {
            return res.status(404).json({ success: false, message:"review not found.."});   
        };

        if((userData._id).toString() !== review.userId.toString() ) {
            return res.status(404).json({ success: false, message:"Unauthorized to delete the review."});   
        };
    
        await review.deleteOne();

        // Update product rating summary
        await updateProductRatingSummary(review.productId);
        
         return res.status(200).json({ success: true , message: 'Review deleted successfully'});    
    } catch (error) {
        console.error('Error deleting review:', error);
        return res.status(500).json({ success: false, message: 'Error deleting review' });
    }
};

const editReview = async (req, res) => {
    try {
        const { reviewId } = req.params;
        const {userData} = res.locals;
        const {rating,reviewTitle,reviewText} = req.body;

        if(!userData ) {
            return res.status(404).json({ success: false, message:"Pls sign in to edit the review..",redirectUrl:"/signin"});   
        }

        const errors = validateReviewForm(req.body);
        if (errors) {
            console.log(errors)
            return res.status(400).json({ success: false, errors });
        };

        const review = await Review.findById(reviewId);
        if(!review) {
            return res.status(404).json({ success: false, message:"review not found.."});   
        }

        if((userData._id).toString() !== review.userId.toString() ) {
            return res.status(404).json({ success: false, message:"unable to edit the review.."});   
        };

        const isVerifiedPurchase = await hasUserPurchasedProductForReview(userData._id ,review.productId);
            
        review.rating = Number(rating);
        review.title = reviewTitle;
        review.feedback = reviewText;
        review.verifiedPurchase = isVerifiedPurchase;

        await review.save();

        // Update product rating summary
        await updateProductRatingSummary(review.productId);
        
        return res.status(200).json({
            success: true,
            message: 'Review updated successfully',
            review
        });

    } catch (error) {
        console.error('Error editing review:', error);
        return res.status(500).json({ message: 'Error submitting review' });
    }
};

const toggleVoteReview = async (req, res) => {
    try {
        const { reviewId } = req.params;
        const { userData } = res.locals;

        if(!userData ) {
            return res.status(404).json({ success: false, message:"Unable to like the review.. pls login",redirectUrl:"/signin"});   
        };

        // Find the review
        const review = await Review.findById(reviewId);
        
        if (!review) {
            return res.status(404).json({ message: 'Review not found' });
        }; 

        const index = review.votedUsers.findIndex(id => id.toString() === userData._id.toString());
    
        if (index === -1) {           
            review.votedUsers.push(userData._id);
        } else {
            review.votedUsers.splice(index, 1);
        };
           
        await review.save();
        
        return res.status(200).json({
            success: true,
            message: ' review liked..',
            review   
        });
    } catch (error) {
        console.error('Error voting for review:', error);
        return res.status(500).json({ message: 'Error processing your vote' });
    }
};





module.exports  = {
    loadHome,
    getProducts,
    getProductsApi,
    getCategoriesApi,
    getBrandsApi,
    getNewArrivalsApi,
    getProductDetails,
    getProductReviews,
    addReview,
    editReview,
    toggleVoteReview,
    deleteProductReview,
}