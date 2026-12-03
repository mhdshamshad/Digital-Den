const Category = require('../../model/categorySchema');
const { updateProductsForCategory } = require("../../utils/helper");
const { deleteCloudinaryImage } = require('../../config/cloudinary');

const categoryInfo = async (req, res, next ) => {
    try {
        const search = req.query.search || "";
        const status = req.query.status || "All";
        const page = parseInt(req.query.page) || 1;
        const limit = 5;

        const query = { isDeleted : false };

        if(search) {
           query.$or = [
            { name: { $regex: search.trim() , $options: 'i' } },
            // { description: { $regex: search.trim() , $options: 'i' } }
        ];

        }
        if (status !== "All") {
            query.isListed = status === 'Listed';
        }

        const categoryData = await Category.find(query)
            .sort({ createdAt: -1 })
            .limit(limit)
            .skip((page - 1) * limit)
            .exec();

        const count = await Category.countDocuments(query);
        res.render("admin/categories", {
             categoryData, 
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

const toggleCategoryStatus = async (req, res) => {
    try {
        const id = req.params.id ;
        const category = await Category.findById(id);

        if(!category) {
            return res.status(404).json({success:false, message:"Category not found"})
        }

        // toggle category status 
        category.isListed = !category.isListed;
        await category.save();
        await updateProductsForCategory(category._id);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
            success: true,
            isListed: category.isListed,
            message: `Category status updated to ${category.isListed ? 'Listed' : 'Unlisted'}`
        });


    } catch (error) {
        console.error('Error toggling status:', error);
        res.status(500).json({ success: false, message: 'Failed to update status' });
        
    }
}

const addCategory = async (req, res , next) => {
    try {
        const { name, description, categoryOffer } = req.body;
        const uploadedImage = req.file ? req.file.path : "";
        const uploadedPublicId = req.file ? (req.file.publicId || req.file.filename || "") : "";

        if (!name) {
            return res.status(400).json({ success: false, message: 'Invalid Category name' });
        }
        const existingCategory = await Category.findOne({ 
            name: { $regex: new RegExp(`^${name}$`, 'i') }
        });
        
        if (existingCategory) {
            if (existingCategory.isDeleted) {
                if (uploadedPublicId && existingCategory.imagePublicId) {
                    await deleteCloudinaryImage(existingCategory.imagePublicId).catch(() => {});
                }
                existingCategory.name = name;
                existingCategory.isDeleted = false;
                existingCategory.description = description;
                existingCategory.categoryOffer = categoryOffer;
                if (uploadedImage) {
                    existingCategory.image = uploadedImage;
                    existingCategory.imagePublicId = uploadedPublicId;
                }
                existingCategory.updatedAt = Date.now();
                existingCategory.isListed = true;
                await existingCategory.save();
                await updateProductsForCategory(existingCategory._id);
                
                return res.json({ success: true, message: 'Category restored successfully' });
            } else {
                if (uploadedPublicId) {
                    await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
                }
                return res.status(400).json({ success: false, message: 'Category name already exists' });
            }
        }

        await Category.create({
            name,
            description,
            categoryOffer,
            image: uploadedImage,
            imagePublicId: uploadedPublicId,
            isListed: true
        });
        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, message: 'Category added successfully' });
          
    } catch (error) {
        error.statusCode = 500; 
        next(error);   
    }
}

const editCategory = async (req, res) => {
    try {
        const { name, description, categoryOffer } = req.body;
        const { id } = req.params;  
        const uploadedImage = req.file ? req.file.path : "";
        const uploadedPublicId = req.file ? (req.file.publicId || req.file.filename || "") : "";

        if (!name) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            return res.status(400).json({ success: false, message: 'Invalid Category name' });
        }

        const existingCategory = await Category.findOne({ 
            name: { $regex: new RegExp(`^${name}$`, 'i') },
            _id: { $ne: id }
        });
        
        if (existingCategory) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            if (existingCategory.isDeleted) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'A deleted category was found with this name. Please restore it by adding with the same Category name.' 
                });
            } else {
                return res.status(400).json({ success: false, message: 'Category name already exists' });
            }
        }

        const currentCategory = await Category.findById(id);
        if (!currentCategory) {
            if (uploadedPublicId) await deleteCloudinaryImage(uploadedPublicId).catch(() => {});
            return res.status(404).json({ success: false, message: 'Category not found' });
        }

        const updateFields = {
            name,
            description,
            categoryOffer,
            updatedAt: Date.now()
        };

        if (uploadedImage) {
            if (currentCategory.imagePublicId) {
                await deleteCloudinaryImage(currentCategory.imagePublicId).catch(() => {});
            }
            updateFields.image = uploadedImage;
            updateFields.imagePublicId = uploadedPublicId;
        }

        await Category.findByIdAndUpdate(id, updateFields, { new: true });

        res.setHeader('Cache-Control', 'no-store');
        res.json({ 
            success: true, 
            message: 'Category updated successfully',
        });
        
    } catch (error) {
        console.error('Error editing category:', error);
        res.status(500).json({ success: false, message: 'Failed to edit category' });
    }
}

const deleteCategory = async (req, res) => {
    try {
        const {id} = req.params;
        const category = await Category.findByIdAndUpdate(
            id,
            {
                isDeleted : true,
                isListed  : false,
                updatedAt : Date.now()
            },
            { new:true }
        );

        if(! category) {
            return res.status(404).json({ success: false, message: 'Category not found' });
        }

        await updateProductsForCategory(category._id);
        
        res.setHeader('Cache-Control', 'no-store');
        res.json({ 
            success: true, 
            message: 'Category deleted successfully',
        });

    } catch (error) {
        console.error('Error deleting category:', error);
        res.status(500).json({ success: false, message: 'Failed to delete category' });
    }
};

module.exports = { 
    categoryInfo, 
    addCategory, 
    editCategory, 
    toggleCategoryStatus, 
    deleteCategory 
};