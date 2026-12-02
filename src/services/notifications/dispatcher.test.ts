import { describe, expect, it, vi } from 'vitest';
import type { DeliveryChannel } from '../../domain/types.js';
import { NotificationDispatcher } from './dispatcher.js';
import type {
  NotificationPayload,
  NotificationProvider,
  NotificationRepository,
  NotificationTarget,
} from './types.js';

function target(
  assignmentId: string,
  deliveryChannel: DeliveryChannel = 'email',
): NotificationTarget {
  const payload: NotificationPayload = {
    eventName: 'Amigo secreto',
    eventDate: new Date('2026-12-20T12:00:00.000Z'),
    budgetInfo: 'R$ 50',
    organizerName: 'Organizador',
    giverName: `Pessoa ${assignmentId}`,
    giverContact: `${assignmentId}@example.com`,
    deliveryChannel,
    receiverName: `Pessoa sorteada ${assignmentId}`,
    receiverWishlist: '',
    receiverWishlistImageKey: null,
  };
  return { assignmentId, payload };
}

describe('NotificationDispatcher', () => {
  it('persists individual success/failure, leaves dry-runs pending, and finalizes event', async () => {
    const targets = [
      target('a1'),
      target('a2'),
      target('a3', 'whatsapp'),
    ];
    const repository: NotificationRepository = {
      notificationTargets: vi.fn(async () => targets),
      updateDeliveryStatus: vi.fn(async () => {}),
      markEventNotifiedIfComplete: vi.fn(async () => {}),
    };
    const email: NotificationProvider = {
      send: vi.fn(async (payload) => payload.giverName === 'Pessoa a1'
        ? { success: true }
        : { success: false, error: 'SMTP unavailable' }),
    };
    const whatsapp: NotificationProvider = {
      send: vi.fn(async () => ({ success: true, simulated: true })),
    };
    const dispatcher = new NotificationDispatcher(repository, { email, whatsapp });

    await expect(dispatcher.dispatch('event-1')).resolves.toEqual({
      attempted: 3,
      sent: 1,
      failed: 1,
      simulated: 1,
    });

    expect(repository.updateDeliveryStatus).toHaveBeenCalledTimes(2);
    expect(repository.updateDeliveryStatus).toHaveBeenCalledWith(
      'event-1',
      'a1',
      'sent',
      null,
      expect.any(Date),
    );
    expect(repository.updateDeliveryStatus).toHaveBeenCalledWith(
      'event-1',
      'a2',
      'failed',
      'SMTP unavailable',
      null,
    );
    expect(repository.markEventNotifiedIfComplete).toHaveBeenCalledWith('event-1');
  });

  it('records thrown provider errors as failed and retries only returned unsent assignments', async () => {
    let deliveryTargets = [target('pending'), target('failed')];
    const repository: NotificationRepository = {
      notificationTargets: vi.fn(async () => deliveryTargets),
      updateDeliveryStatus: vi.fn(async (_event, assignmentId, status) => {
        if (status === 'sent') {
          deliveryTargets = deliveryTargets.filter(({ assignmentId: id }) => id !== assignmentId);
        }
      }),
      markEventNotifiedIfComplete: vi.fn(async () => {}),
    };
    const send = vi.fn()
      .mockRejectedValueOnce(new Error('SMTP connection failed'))
      .mockResolvedValue({ success: true });
    const provider: NotificationProvider = { send };
    const dispatcher = new NotificationDispatcher(repository, {
      email: provider,
      whatsapp: provider,
    });

    await dispatcher.dispatch('event-1');
    await dispatcher.dispatch('event-1');

    expect(repository.updateDeliveryStatus).toHaveBeenCalledWith(
      'event-1',
      'pending',
      'failed',
      'SMTP connection failed',
      null,
    );
    expect(send).toHaveBeenCalledTimes(3);
    expect(repository.notificationTargets).toHaveBeenCalledTimes(2);
  });

  it('limits concurrent provider calls to batches of five', async () => {
    const targets = Array.from({ length: 11 }, (_, index) => target(`a${index}`));
    const repository: NotificationRepository = {
      notificationTargets: vi.fn(async () => targets),
      updateDeliveryStatus: vi.fn(async () => {}),
      markEventNotifiedIfComplete: vi.fn(async () => {}),
    };
    let active = 0;
    let maximumActive = 0;
    const provider: NotificationProvider = {
      send: async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return { success: true };
      },
    };
    const dispatcher = new NotificationDispatcher(repository, {
      email: provider,
      whatsapp: provider,
    });

    await dispatcher.dispatch('event-1');

    expect(maximumActive).toBeLessThanOrEqual(5);
  });
});
