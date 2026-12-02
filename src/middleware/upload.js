
const multer = require('multer');

const MAX_IMAGE_SIZE = 8 * 1024 * 1024;

const allowedImageTypes = [
  'image/jpeg',
  'image/png',
  'image/webp'
];

const storage = multer.memoryStorage();

const fileFilter = (req, file, callback) => {
  if (!allowedImageTypes.includes(file.mimetype)) {
    const error = new Error(
      'Only JPG, PNG, and WEBP images are allowed.'
    );

    error.statusCode = 400;
    return callback(error);
  }

  callback(null, true);
};

const imageUploader = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_IMAGE_SIZE,
    files: 1,
    fields: 10,
    parts: 12
  }
});

// Expects the uploaded image field to be named "image".
function uploadImage(req, res, next) {
  imageUploader.single('image')(req, res, error => {
    if (error) {
      return next(error);
    }

    next();
  });
}

module.exports = {
  uploadImage,
  MAX_IMAGE_SIZE,
  allowedImageTypes
};
