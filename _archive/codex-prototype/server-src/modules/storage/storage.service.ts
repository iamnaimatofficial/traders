import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';

const allowed = new Map([['image/png', '.png'], ['image/jpeg', '.jpg'], ['image/webp', '.webp']]);

export async function saveBusinessLogo(file: Express.Multer.File) {
  const extension = allowed.get(file.mimetype);
  if (!extension) throw new AppError(422, 'Logo must be a PNG, JPEG, or WebP image.', 'INVALID_FILE_TYPE');
  if (file.size > 2 * 1024 * 1024) throw new AppError(422, 'Logo must be smaller than 2 MB.', 'FILE_TOO_LARGE');
  const directory = path.resolve(env.UPLOAD_DIR, 'business'); await mkdir(directory, { recursive: true });
  const filename = `${randomUUID()}${extension}`; const target = path.resolve(directory, filename);
  if (!target.startsWith(directory + path.sep)) throw new AppError(400, 'Invalid file path.', 'INVALID_PATH');
  await writeFile(target, file.buffer);
  return `/uploads/business/${filename}`;
}
