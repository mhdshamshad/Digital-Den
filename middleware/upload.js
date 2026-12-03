const multer = require('multer');
const CloudinaryStorage = require('./cloudinaryStorage');

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Only JPEG, PNG, GIF, and WEBP files are allowed'), false);
  }
};

const upload = multer({
  storage: new CloudinaryStorage('digital-den/products', {
    transformation: [{ width: 1200, crop: 'limit', quality: 'auto:good', fetch_format: 'auto' }]
  }),
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 },
}).fields([
  { name: 'cardImage', maxCount: 1 },
  { name: 'productImages', maxCount: 4 },
]);

const uploadCategoryImage = multer({
  storage: new CloudinaryStorage('digital-den/categories', {
    transformation: [{ width: 900, height: 700, crop: 'limit', quality: 'auto:good', fetch_format: 'auto' }]
  }),
  fileFilter,
  limits: { fileSize: 3 * 1024 * 1024 },
}).single('image');

const uploadBrandImage = multer({
  storage: new CloudinaryStorage('digital-den/brands', {
    transformation: [{ width: 600, height: 600, crop: 'limit', quality: 'auto:good', fetch_format: 'auto' }]
  }),
  fileFilter,
  limits: { fileSize: 3 * 1024 * 1024 },
}).single('image');

upload.uploadCategoryImage = uploadCategoryImage;
upload.uploadBrandImage = uploadBrandImage;

module.exports = upload;
