import type { DeliveryChannel } from '../../domain/types.js';
import type {
  NotificationProvider,
  NotificationRepository,
  NotificationSendResult,
} from './types.js';

const BATCH_SIZE = 5;

export interface DispatchSummary {
  attempted: number;
  sent: number;
  failed: number;
  simulated: number;
}

export class NotificationDispatchError extends Error {
  constructor(public readonly code: 'ASSIGNMENT_NOT_RETRYABLE') {
    super(code);
    this.name = 'NotificationDispatchError';
  }
}

export class NotificationDispatcher {
  constructor(
    private readonly repository: NotificationRepository,
    private readonly providers: Record<DeliveryChannel, NotificationProvider>,
  ) {}

  async dispatch(eventId: string): Promise<DispatchSummary> {
    const targets = await this.repository.notificationTargets(eventId);
    return this.dispatchTargets(eventId, targets);
  }

  async resend(eventId: string, assignmentId: string): Promise<DispatchSummary> {
    const targets = await this.repository.notificationTargets(eventId);
    const target = targets.find((item) => item.assignmentId === assignmentId);
    if (!target) {
      throw new NotificationDispatchError('ASSIGNMENT_NOT_RETRYABLE');
    }
    return this.dispatchTargets(eventId, [target]);
  }

  private async dispatchTargets(
    eventId: string,
    targets: Awaited<ReturnType<NotificationRepository['notificationTargets']>>,
  ): Promise<DispatchSummary> {
    const summary: DispatchSummary = {
      attempted: targets.length,
      sent: 0,
      failed: 0,
      simulated: 0,
    };

    for (let offset = 0; offset < targets.length; offset += BATCH_SIZE) {
      const batch = targets.slice(offset, offset + BATCH_SIZE);
      await Promise.all(batch.map(async ({ assignmentId, payload }) => {
        let result: NotificationSendResult;
        try {
          result = await this.providers[payload.deliveryChannel].send(payload);
        } catch (error) {
          result = {
            success: false,
            error: error instanceof Error ? error.message : 'Notification provider failed',
          };
        }

        if (result.simulated) {
          summary.simulated += 1;
          return;
        }

        if (result.success) {
          await this.repository.updateDeliveryStatus(
            eventId,
            assignmentId,
            'sent',
            null,
            new Date(),
          );
          summary.sent += 1;
          return;
        }

        const errorMessage = result.error ?? 'Notification provider reported failure';
        await this.repository.updateDeliveryStatus(
          eventId,
          assignmentId,
          'failed',
          errorMessage,
          null,
        );
        summary.failed += 1;
      }));
    }

    await this.repository.markEventNotifiedIfComplete(eventId);
    return summary;
  }
}
