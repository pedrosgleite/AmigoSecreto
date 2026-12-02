import type { DeliveryChannel, DeliveryStatus } from '../../domain/types.js';

export interface NotificationPayload {
  eventName: string;
  eventDate: Date | null;
  budgetInfo: string;
  organizerName: string;
  giverName: string;
  giverContact: string;
  deliveryChannel: DeliveryChannel;
  receiverName: string;
  receiverWishlist: string;
  receiverWishlistImageKey: string | null;
}

export interface NotificationSendResult {
  success: boolean;
  error?: string;
  simulated?: boolean;
}

export interface NotificationProvider {
  send(payload: NotificationPayload): Promise<NotificationSendResult>;
}

export interface NotificationTarget {
  assignmentId: string;
  payload: NotificationPayload;
}

export interface NotificationRepository {
  notificationTargets(eventId: string): Promise<NotificationTarget[]>;
  updateDeliveryStatus(
    eventId: string,
    assignmentId: string,
    status: DeliveryStatus,
    error: string | null,
    sentAt: Date | null,
  ): Promise<void>;
  markEventNotifiedIfComplete(eventId: string): Promise<void>;
}
