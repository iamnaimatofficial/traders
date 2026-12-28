import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { conflict } from '../../utils/app-error.js';
import { getAuthenticatedUser } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/auth.service.js';
import { IMAGE_TYPES, discardStored, releaseStored, storeFile } from '../storage/storage.service.js';
import type { StoredFile, StoredRef } from '../storage/storage.service.js';

/**
 * A person's own profile picture.
 *
 * Nobody names a user here: both functions take the id of whoever is signed in,
 * so one person cannot change another's picture.
 */

export const PICTURE_MAX_BYTES = 3 * 1024 * 1024;

async function pictureRef(userId: string): Promise<StoredRef> {
  const row = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { imagePath: true, imageKey: true } });
  return { url: row.imagePath, key: row.imageKey };
}

export async function setOwnPicture(userId: string, file: { buffer: Buffer; mimetype: string }): Promise<AuthenticatedUser> {
  const previous = await pictureRef(userId);

  const stored = await storeFile({
    bucket: 'users',
    ownerId: userId,
    buffer: file.buffer,
    mimeType: file.mimetype,
    maxBytes: PICTURE_MAX_BYTES,
    allowedTypes: IMAGE_TYPES,
  });

  try {
    // As for a product picture: in R2 the same picture is the same object, so the row
    // is changed only if it still says what it said when it was read.
    const swapped = await prisma.user.updateMany({
      where: stored.objectKey ? { id: userId, imagePath: previous.url, imageKey: previous.key } : { id: userId },
      data: { imagePath: stored.url, imageKey: stored.objectKey },
    });

    if (swapped.count === 0) {
      const now = await prisma.user.findUnique({ where: { id: userId }, select: { imageKey: true } });
      // The same picture, saved by a request that got there first: nothing to undo.
      if (stored.objectKey && now?.imageKey === stored.objectKey) return getAuthenticatedUser(userId);
      throw conflict('Your picture was changed from somewhere else a moment ago. Reload and try again.');
    }
  } catch (error) {
    await discardUnlessInUse(userId, stored);
    throw error;
  }

  await releaseStored('users', userId, previous, stored.key);
  logger.info({ userId, bytes: stored.bytes }, 'Profile picture updated');
  return getAuthenticatedUser(userId);
}

/** Takes back what this request stored, unless the person's record now names it. */
async function discardUnlessInUse(userId: string, stored: StoredFile): Promise<void> {
  if (stored.objectKey) {
    try {
      if ((await prisma.user.count({ where: { imageKey: stored.objectKey } })) > 0) return;
    } catch {
      return;
    }
  }
  await discardStored('users', userId, stored);
}

export async function removeOwnPicture(userId: string): Promise<AuthenticatedUser> {
  const previous = await pictureRef(userId);
  await prisma.user.update({ where: { id: userId }, data: { imagePath: null, imageKey: null } });
  await releaseStored('users', userId, previous);
  return getAuthenticatedUser(userId);
}
