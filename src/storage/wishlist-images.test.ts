import { describe, expect, it, vi } from 'vitest';
import type { EventRepository } from '../persistence/repositories.js';
import {
  MAX_WISHLIST_IMAGE_BYTES,
  WishlistImageService,
  type WishlistImage,
  type WishlistImageStorage,
} from './wishlist-images.js';

const validPng: WishlistImage = {
  contentType: 'image/png',
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
};

function setup(previousKey: string | null = null) {
  const repository = {
    setWishlistImageKey: vi.fn(async () => previousKey),
    wishlistImageKey: vi.fn(async () => previousKey),
  } as unknown as Pick<EventRepository, 'setWishlistImageKey' | 'wishlistImageKey'>;
  const storage: WishlistImageStorage = {
    put: vi.fn(async () => {}),
    get: vi.fn(async () => ({
      bytes: validPng.bytes,
      contentType: 'image/png' as const,
    })),
    signedReadUrl: vi.fn(async (key: string) => `https://signed.example/${key}`),
    delete: vi.fn(async () => {}),
  };
  return {
    repository,
    storage,
    service: new WishlistImageService(repository, storage),
  };
}

describe('WishlistImageService', () => {
  it('uploads image privately, stores only its key, and returns a signed URL', async () => {
    const { repository, storage, service } = setup('old/image.jpg');

    const result = await service.upload('event 1', 'participant/1', validPng);

    expect(result.key).toMatch(/^wishlists\/event%201\/participant%2F1\/.+\.png$/);
    expect(result.url).toBe(`https://signed.example/${result.key}`);
    expect(storage.put).toHaveBeenCalledWith(result.key, validPng, 'image/png');
    expect(repository.setWishlistImageKey).toHaveBeenCalledWith(
      'event 1',
      'participant/1',
      result.key,
    );
    expect(storage.delete).toHaveBeenCalledWith('old/image.jpg');
  });

  it('rejects unsupported, invalid, and oversized images before upload', async () => {
    const { storage, service } = setup();

    await expect(service.upload('event', 'participant', {
      ...validPng,
      contentType: 'image/gif',
    })).rejects.toThrow('JPEG, PNG, or WebP');
    await expect(service.upload('event', 'participant', {
      contentType: 'image/png',
      bytes: new Uint8Array([0, 1, 2]),
    })).rejects.toThrow('does not match');
    await expect(service.upload('event', 'participant', {
      ...validPng,
      bytes: new Uint8Array(MAX_WISHLIST_IMAGE_BYTES + 1),
    })).rejects.toThrow('no larger than');

    expect(storage.put).not.toHaveBeenCalled();
  });

  it('removes the uploaded object if saving the key fails', async () => {
    const { repository, storage, service } = setup();
    vi.mocked(repository.setWishlistImageKey).mockRejectedValueOnce(
      new Error('database unavailable'),
    );

    await expect(service.upload('event', 'participant', validPng))
      .rejects.toThrow('database unavailable');

    expect(storage.put).toHaveBeenCalledOnce();
    expect(storage.delete).toHaveBeenCalledOnce();
  });

  it('returns a signed URL for the stored key and removes the image', async () => {
    const { repository, storage, service } = setup('wishlists/event/p1/image.png');

    await expect(service.getUrl('event', 'p1'))
      .resolves.toBe('https://signed.example/wishlists/event/p1/image.png');
    await service.remove('event', 'p1');

    expect(storage.delete).toHaveBeenCalledWith('wishlists/event/p1/image.png');
    expect(repository.setWishlistImageKey).toHaveBeenCalledWith('event', 'p1', null);
  });
});
