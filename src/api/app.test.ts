import { describe, expect, it, vi } from 'vitest';
import type { Assignment, Event, Participant } from '../domain/types.js';
import { SecretSantaDrawException } from '../domain/draw.js';
import { EventRepositoryError } from '../persistence/repositories.js';
import { NotificationDispatcher } from '../services/notifications/dispatcher.js';
import type {
  NotificationProvider,
  NotificationRepository,
  NotificationTarget,
} from '../services/notifications/types.js';
import type { WishlistImageService } from '../storage/wishlist-images.js';
import { createApiApp } from './app.js';

const event: Event = {
  id: 'event-1',
  title: 'Amigo secreto',
  organizerName: 'Ana',
  organizerContact: 'ana@example.com',
  budgetInfo: 'R$ 50',
  eventDate: new Date('2026-12-20T12:00:00.000Z'),
  status: 'drawn',
};

const participant: Participant = {
  id: 'p1',
  eventId: event.id,
  name: 'Ana',
  deliveryChannel: 'email',
  contactValue: 'ana@example.com',
  wishlist: '',
  wishlistImageKey: null,
};

const assignment: Assignment = {
  id: 'a1',
  eventId: event.id,
  giverId: 'p1',
  receiverId: 'p2',
  deliveryStatus: 'pending',
  deliveryError: null,
  sentAt: null,
};

function createFixture(
  targets: NotificationTarget[] = [],
  wishlistImages?: Pick<WishlistImageService, 'upload' | 'remove'>,
) {
  const repository = {
    create: vi.fn(async () => {}),
    findById: vi.fn(async () => event),
    participants: vi.fn(async () => [participant]),
    constraints: vi.fn(async () => []),
    assignments: vi.fn(async () => [assignment]),
    addParticipantIfAllowed: vi.fn(async () => {}),
    removeParticipantIfAllowed: vi.fn(async () => {}),
    updateParticipantIfAllowed: vi.fn(async () => {}),
    addConstraintIfAllowed: vi.fn(async () => {}),
    removeConstraintIfAllowed: vi.fn(async () => {}),
    updateParticipantContact: vi.fn(async () => {}),
    drawEvent: vi.fn(async () => [{ giverId: 'p1', receiverId: 'p2' }]),
    redrawEvent: vi.fn(async () => [{ giverId: 'p1', receiverId: 'p2' }]),
  };
  const notificationRepository: NotificationRepository = {
    notificationTargets: vi.fn(async () => targets),
    updateDeliveryStatus: vi.fn(async () => {}),
    markEventNotifiedIfComplete: vi.fn(async () => {}),
  };
  const send = vi.fn(async () => ({ success: true }));
  const provider: NotificationProvider = { send };
  const dispatcher = new NotificationDispatcher(notificationRepository, {
    email: provider,
    whatsapp: provider,
  });
  return {
    app: createApiApp({
      repository,
      dispatcher,
      ...(wishlistImages ? { wishlistImages } : {}),
    }),
    repository,
    notificationRepository,
    dispatcher,
    send,
  };
}

describe('local API', () => {
  it('serves the organizer interface and its static assets', async () => {
    const { app } = createFixture();

    const page = await app.request('/');
    const script = await app.request('/app.js');

    expect(page.status).toBe(200);
    expect(await page.text()).toContain('ORGANIZE COM LEVEZA');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('javascript');
  });

  it('creates only validated draft events', async () => {
    const { app, repository } = createFixture();
    const invalid = await app.request('/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '' }),
    });
    expect(invalid.status).toBe(400);

    const response = await app.request('/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Natal',
        organizerName: 'Ana',
        organizerContact: 'ana@example.com',
        budgetInfo: 'R$ 50',
        eventDate: '2026-12-20T12:00:00.000Z',
      }),
    });
    const body = await response.json() as Event;
    expect(response.status).toBe(201);
    expect(body.status).toBe('draft');
    expect(repository.create).toHaveBeenCalledOnce();
  });

  it('accepts a participant wishlist image upload', async () => {
    const wishlistImages = {
      upload: vi.fn(async () => ({
        key: 'wishlists/event-1/p1/photo.png',
        url: 'https://signed.example/photo.png',
      })),
      remove: vi.fn(async () => {}),
    };
    const { app } = createFixture([], wishlistImages);
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const response = await app.request(
      '/events/event-1/participants/p1/wishlist-image',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: bytes,
      },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ url: 'https://signed.example/photo.png' });
    expect(wishlistImages.upload).toHaveBeenCalledWith(
      'event-1',
      'p1',
      { bytes, contentType: 'image/png' },
    );
  });

  it('updates participant details through the validated API route', async () => {
    const { app, repository } = createFixture();

    const response = await app.request('/events/event-1/participants/p1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Ana Atualizada',
        deliveryChannel: 'email',
        contactValue: 'ana+novo@example.com',
        wishlist: 'Livros',
      }),
    });

    expect(response.status).toBe(204);
    expect(repository.updateParticipantIfAllowed).toHaveBeenCalledWith(
      'event-1',
      'p1',
      {
        name: 'Ana Atualizada',
        deliveryChannel: 'email',
        contactValue: 'ana+novo@example.com',
        wishlist: 'Livros',
      },
    );
  });

  it('never exposes receiver IDs in event details or draw responses', async () => {
    const { app } = createFixture();
    const details = await app.request('/events/event-1');
    const detailsBody = await details.text();
    expect(details.status).toBe(200);
    expect(detailsBody).not.toContain('receiverId');
    expect(detailsBody).not.toContain('receiver_id');

    const draw = await app.request('/events/event-1/draw', { method: 'POST' });
    expect(draw.status).toBe(200);
    expect(await draw.json()).toEqual({ status: 'drawn', assignmentsCount: 1 });
  });

  it('returns the draw validation code with HTTP 422', async () => {
    const { app, repository } = createFixture();
    repository.drawEvent.mockRejectedValueOnce(
      new SecretSantaDrawException('INSUFFICIENT_PARTICIPANTS'),
    );

    const response = await app.request('/events/event-1/draw', { method: 'POST' });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: 'INSUFFICIENT_PARTICIPANTS' });
  });

  it('redraws without exposing pairs and returns a conflict after any successful send', async () => {
    const { app, repository } = createFixture();
    const response = await app.request('/events/event-1/redraw', { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'drawn', assignmentsCount: 1 });
    expect(repository.redrawEvent).toHaveBeenCalledWith('event-1');

    repository.redrawEvent.mockRejectedValueOnce(
      new EventRepositoryError('EVENT_ALREADY_NOTIFIED'),
    );
    const rejected = await app.request('/events/event-1/redraw', { method: 'POST' });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({ error: 'EVENT_ALREADY_NOTIFIED' });
  });

  it('prevents a redraw while notifications are being dispatched', async () => {
    const { app, dispatcher } = createFixture();
    let finishDispatch: (() => void) | undefined;
    vi.spyOn(dispatcher, 'dispatch').mockImplementation(() => new Promise((resolve) => {
      finishDispatch = () => resolve({
        attempted: 1,
        sent: 1,
        failed: 0,
        simulated: 0,
      });
    }));

    const notificationRequest = app.request('/events/event-1/notify', { method: 'POST' });
    await vi.waitFor(() => expect(dispatcher.dispatch).toHaveBeenCalledOnce());
    const redrawResponse = await app.request('/events/event-1/redraw', { method: 'POST' });

    expect(redrawResponse.status).toBe(409);
    expect(await redrawResponse.json()).toEqual({ error: 'EVENT_OPERATION_IN_PROGRESS' });
    finishDispatch?.();
    expect((await notificationRequest).status).toBe(200);
  });

  it('updates contact and retries only the requested failed or pending assignment', async () => {
    const targets: NotificationTarget[] = [
      {
        assignmentId: 'a1',
        payload: {
          eventName: event.title,
          eventDate: event.eventDate,
          budgetInfo: event.budgetInfo,
          organizerName: event.organizerName,
          giverName: participant.name,
          giverContact: participant.contactValue,
          deliveryChannel: 'email',
          receiverName: 'Bia',
          receiverWishlist: '',
          receiverWishlistImageKey: null,
        },
      },
      {
        assignmentId: 'a2',
        payload: {
          eventName: event.title,
          eventDate: event.eventDate,
          budgetInfo: event.budgetInfo,
          organizerName: event.organizerName,
          giverName: 'Bia',
          giverContact: 'bia@example.com',
          deliveryChannel: 'email',
          receiverName: 'Caio',
          receiverWishlist: '',
          receiverWishlistImageKey: null,
        },
      },
    ];
    const { app, repository, notificationRepository, send } = createFixture(targets);
    const contact = await app.request('/events/event-1/participants/p1/contact', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deliveryChannel: 'email',
        contactValue: 'ana+new@example.com',
      }),
    });
    expect(contact.status).toBe(200);
    expect(repository.updateParticipantContact).toHaveBeenCalledWith(
      'event-1',
      'p1',
      'email',
      'ana+new@example.com',
    );

    const resend = await app.request('/events/event-1/assignments/a2/resend', {
      method: 'POST',
    });
    expect(resend.status).toBe(200);
    expect(await resend.json()).toEqual({
      attempted: 1,
      sent: 1,
      failed: 0,
      simulated: 0,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(notificationRepository.updateDeliveryStatus).toHaveBeenCalledWith(
      'event-1',
      'a2',
      'sent',
      null,
      expect.any(Date),
    );
  });
});
