const Brand = require('../../model/brandSchema');
const { updateProductsForBrand } = require("../../utils/helper");
const { deleteCloudinaryImage } = require('../../config/cloudinary');

const brandInfo = async (req, res , next) => {
    try {
        const search = req.query.search || "";
        const status = req.query.status || "All";
        const page = parseInt(req.query.page) || 1;
        const limit = 5;

        const query = { isDeleted: false };

        if (search) {
            query.brandName  = { $regex: search.trim(), $options: 'i' };
        }
    
        if (status !== "All") {
            query.isListed = status === 'Listed';
        }

        const brandData = await Brand.find(query)
            .sort({ createdAt: -1 })
            .limit(limit)
            .skip((page - 1) * limit)
            .exec();

        const count = await Brand.countDocuments(query);
        res.render("admin/brands", { 
            brandData, 
            page,
            limit,
            count,
            search,
            status
        });

    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

const toggleBrandStatus = async (req, res, next) => {
    try {
        const id = req.params.id;
        const brand = await Brand.findById(id); 

        if (!brand) {
            return res.status(404).json({ success: false, message: "Brand not found" });
        }

        // Toggle brand status
        brand.isListed = !brand.isListed;
        await brand.save();
        await updateProductsForBrand(brand._id);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
            success: true,
            isListed: brand.isListed,
            message: `Brand status updated to ${brand.isListed ? 'Listed' : 'Unlisted'}`
        });

    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

const addBrand = async (req, res ,next) => {
    try {
        let { name, brandOffer } = req.body;
        const uploadedImage = req.file ? req.file.path : "";
        const uploadedPublicId = req.file ? (req.file.publicId || req.file.filename || "") : "";

        if (!name) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            return res.status(400).json({ success: false, message: 'Invalid brand name' });
        }
        const existingBrand = await Brand.findOne({ 
            brandName: { $regex: new RegExp(`^${name}$`, 'i') }
        });
        
        if (existingBrand) {
            if (existingBrand.isDeleted) {
                if (uploadedPublicId && existingBrand.imagePublicId) {
                    await deleteCloudinaryImage(existingBrand.imagePublicId).catch(() => {});
                }
                existingBrand.brandName = name;
                existingBrand.isDeleted = false;
                existingBrand.brandOffer = brandOffer;
                if (uploadedImage) {
                    existingBrand.image = uploadedImage;
                    existingBrand.imagePublicId = uploadedPublicId;
                }
                existingBrand.updatedAt = Date.now();
                existingBrand.isListed = true;
                await existingBrand.save();
                await updateProductsForBrand(existingBrand._id);
                
                return res.json({ success: true, message: 'Brand restored successfully' });
            } else {
                if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
                return res.status(400).json({ success: false, message: 'Brand name already exists' });
            }
        }
        
        await Brand.create({ 
            brandName: name, 
            brandOffer,
            image: uploadedImage,
            imagePublicId: uploadedPublicId,
            isListed: true 
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, message: 'Brand added successfully' });

    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

const editBrand = async (req, res ,next ) => {
    try {
        const { name, brandOffer } = req.body; 
        const { id } = req.params;
        const uploadedImage = req.file ? req.file.path : "";
        const uploadedPublicId = req.file ? (req.file.publicId || req.file.filename || "") : "";

        const existingBrand = await Brand.findOne({ 
            brandName: { $regex: new RegExp(`^${name}$`, 'i') },
            _id: { $ne: id }
        });
        
        if (existingBrand) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            if (existingBrand.isDeleted) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'A deleted brand was found with this name. Please restore it by adding with the same Brand name.' 
                });
            } else {
                return res.status(400).json({ success: false, message: 'Brand name already exists' });
            }
        }

        const currentBrand = await Brand.findById(id);
        if (!currentBrand) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            return res.status(404).json({ success: false, message: 'Brand not found' });
        }

        const updateFields = {
            brandName: name,
            brandOffer,
            updatedAt: Date.now()
        };

        if (uploadedImage) {
            if (currentBrand.imagePublicId) {
                await deleteCloudinaryImage(currentBrand.imagePublicId).catch(() => {});
            }
            updateFields.image = uploadedImage;
            updateFields.imagePublicId = uploadedPublicId;
        }

        await Brand.findByIdAndUpdate(id, updateFields, { new: true });

        res.setHeader('Cache-Control', 'no-store');
        res.json({
            success: true,
            message: 'Brand updated successfully',
        });

    } catch (error) {
        error.statusCode = 500; 
        next(error);
    }
};

const deleteBrand = async (req, res) => {
    try {
        const { id } = req.params;
        const brand = await Brand.findByIdAndUpdate( 
            id,
            {
                isDeleted: true,
                isListed: false,
                updatedAt: Date.now()
            },
            { new: true }
        );

        if (!brand) {
            return res.status(404).json({ success: false, message: 'Brand not found' });
        }

        await updateProductsForBrand(brand._id);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
            success: true,
            message: 'Brand deleted successfully',
        });

    } catch (error) {
        console.error('Error deleting brand:', error);
        res.status(500).json({ success: false, message: 'Failed to delete brand' });
    }
};

module.exports = {
    brandInfo, 
    addBrand,  
    editBrand, 
    toggleBrandStatus,
    deleteBrand 
};