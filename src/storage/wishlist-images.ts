import { randomUUID } from 'node:crypto';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { EventRepository } from '../persistence/repositories.js';

config({ path: [resolve(process.cwd(), '.env.local'), resolve(process.cwd(), '.env')] });

export const WISHLIST_IMAGE_BUCKET = 'wishlist-images';
export const MAX_WISHLIST_IMAGE_BYTES = 5 * 1024 * 1024;
const SIGNED_URL_EXPIRY_SECONDS = 15 * 60;

const imageTypes = {
  'image/jpeg': {
    extension: 'jpg',
    matches: (bytes: Uint8Array) =>
      bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  'image/png': {
    extension: 'png',
    matches: (bytes: Uint8Array) =>
      bytes.length >= 8
      && bytes[0] === 0x89
      && bytes[1] === 0x50
      && bytes[2] === 0x4e
      && bytes[3] === 0x47
      && bytes[4] === 0x0d
      && bytes[5] === 0x0a
      && bytes[6] === 0x1a
      && bytes[7] === 0x0a,
  },
  'image/webp': {
    extension: 'webp',
    matches: (bytes: Uint8Array) =>
      bytes.length >= 12
      && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP',
  },
} as const;

export type WishlistImageContentType = keyof typeof imageTypes;

function isWishlistImageContentType(
  contentType: string,
): contentType is WishlistImageContentType {
  return Object.hasOwn(imageTypes, contentType);
}

export interface WishlistImage {
  bytes: Uint8Array;
  contentType: string;
}

export interface StoredWishlistImage extends WishlistImage {
  contentType: WishlistImageContentType;
}

export type WishlistImageErrorCode =
  | 'INVALID_IMAGE_TYPE'
  | 'IMAGE_TOO_LARGE'
  | 'INVALID_IMAGE_CONTENT';

export class WishlistImageValidationError extends Error {
  constructor(public readonly code: WishlistImageErrorCode, message: string) {
    super(message);
    this.name = 'WishlistImageValidationError';
  }
}
export interface WishlistImageStorage {
  put(key: string, image: WishlistImage, contentType: WishlistImageContentType): Promise<void>;
  get(key: string): Promise<StoredWishlistImage>;
  signedReadUrl(key: string): Promise<string>;
  delete(key: string): Promise<void>;
}

export class NeonS3WishlistImageStorage implements WishlistImageStorage {
  private readonly client: S3Client;

  constructor() {
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    const endpoint = process.env.AWS_ENDPOINT_URL_S3;
    const region = process.env.AWS_REGION;
    const requiredVariables = [
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
      'AWS_ENDPOINT_URL_S3',
      'AWS_REGION',
    ] as const;
    const values = [accessKeyId, secretAccessKey, endpoint, region];
    const missing = requiredVariables.filter((_, index) => !values[index]);
    if (missing.length > 0) {
      throw new Error(`Missing Neon Object Storage environment variables: ${missing.join(', ')}`);
    }
    if (!accessKeyId || !secretAccessKey || !endpoint || !region) {
      throw new Error('Neon Object Storage environment is incomplete');
    }

    this.client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });
  }

  async put(
    key: string,
    image: WishlistImage,
    contentType: WishlistImageContentType,
  ): Promise<void> {
    await this.client.send(new PutObjectCommand({
      Bucket: WISHLIST_IMAGE_BUCKET,
      Key: key,
      Body: image.bytes,
      ContentType: contentType,
    }));
  }

  async get(key: string): Promise<StoredWishlistImage> {
    const result = await this.client.send(new GetObjectCommand({
      Bucket: WISHLIST_IMAGE_BUCKET,
      Key: key,
    }));
    const contentType = result.ContentType;
    if (!result.Body || !contentType || !isWishlistImageContentType(contentType)) {
      throw new Error('Stored wishlist image has no valid body or content type');
    }

    return {
      bytes: new Uint8Array(await result.Body.transformToByteArray()),
      contentType,
    };
  }

  signedReadUrl(key: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: WISHLIST_IMAGE_BUCKET,
        Key: key,
      }),
      { expiresIn: SIGNED_URL_EXPIRY_SECONDS },
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({
      Bucket: WISHLIST_IMAGE_BUCKET,
      Key: key,
    }));
  }
}

export class WishlistImageService {
  constructor(
    private readonly repository: Pick<
      EventRepository,
      'setWishlistImageKey' | 'wishlistImageKey'
    >,
    private readonly storage: WishlistImageStorage,
  ) {}

  async upload(
    eventId: string,
    participantId: string,
    image: WishlistImage,
  ): Promise<{ key: string; url: string }> {
    if (!isWishlistImageContentType(image.contentType)) {
      throw new WishlistImageValidationError(
        'INVALID_IMAGE_TYPE',
        'Wishlist image must be JPEG, PNG, or WebP',
      );
    }
    const type = imageTypes[image.contentType];
    if (image.bytes.length > MAX_WISHLIST_IMAGE_BYTES) {
      throw new WishlistImageValidationError(
        'IMAGE_TOO_LARGE',
        `Wishlist image must be no larger than ${MAX_WISHLIST_IMAGE_BYTES} bytes`,
      );
    }
    if (image.bytes.length === 0) {
      throw new WishlistImageValidationError(
        'INVALID_IMAGE_CONTENT',
        'Wishlist image must not be empty',
      );
    }
    if (!type.matches(image.bytes)) {
      throw new WishlistImageValidationError(
        'INVALID_IMAGE_CONTENT',
        'Image content does not match its content type',
      );
    }

    const key = `wishlists/${encodeURIComponent(eventId)}/${encodeURIComponent(participantId)}/${randomUUID()}.${type.extension}`;
    await this.storage.put(key, image, image.contentType);

    let previousKey: string | null;
    try {
      previousKey = await this.repository.setWishlistImageKey(eventId, participantId, key);
    } catch (error) {
      try {
        await this.storage.delete(key);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Could not save wishlist image metadata or clean up the uploaded object',
        );
      }
      throw error;
    }

    if (previousKey) {
      await this.storage.delete(previousKey);
    }

    return { key, url: await this.storage.signedReadUrl(key) };
  }

  async getUrl(eventId: string, participantId: string): Promise<string | null> {
    const key = await this.repository.wishlistImageKey(eventId, participantId);
    return key ? this.storage.signedReadUrl(key) : null;
  }

  async remove(eventId: string, participantId: string): Promise<void> {
    const key = await this.repository.wishlistImageKey(eventId, participantId);
    if (!key) {
      return;
    }
    await this.storage.delete(key);
    await this.repository.setWishlistImageKey(eventId, participantId, null);
  }
}
