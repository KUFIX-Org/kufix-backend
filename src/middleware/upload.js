import multer from 'multer';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 20,
    fieldNameSize: 100,
    fieldSize: 64 * 1024,
    parts: 21,
  },
});

export const singleImage = upload.single('image');
export const singleAvatar = upload.single('avatarFile');
export const singleDocument = upload.single('document');
export const singleAttachment = upload.single('attachment');
