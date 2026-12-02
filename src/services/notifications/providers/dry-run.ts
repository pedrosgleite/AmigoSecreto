import type { DeliveryChannel } from '../../../domain/types.js';
import type { NotificationPayload, NotificationProvider } from '../types.js';

export class DryRunNotificationProvider implements NotificationProvider {
  constructor(
    private readonly channel: DeliveryChannel,
    private readonly log: (message: string) => void = (message) => console.info(message),
  ) {}

  async send(payload: NotificationPayload) {
    if (payload.deliveryChannel !== this.channel) {
      throw new Error(`Dry-run provider configured for ${this.channel} cannot send ${payload.deliveryChannel}`);
    }

    this.log(`[dry-run] ${this.channel} notification simulated; recipient and message redacted.`);
    return { success: true, simulated: true };
  }
}
