export const MIN_PARTICIPANTS = 3;
export const MAX_PARTICIPANTS = 50;

export type EventStatus = 'draft' | 'drawn' | 'notified';
export type DeliveryChannel = 'whatsapp' | 'email';
export type ConstraintType = 'cannot_draw' | 'must_draw';
export type DeliveryStatus = 'pending' | 'sent' | 'failed';

export interface Event {
  id: string;
  title: string;
  organizerName: string;
  organizerContact: string;
  budgetInfo: string;
  eventDate: Date;
  status: EventStatus;
}

export interface Participant {
  id: string;
  eventId: string;
  name: string;
  deliveryChannel: DeliveryChannel;
  contactValue: string;
  wishlist: string;
  wishlistImageKey: string | null;
}

export interface Constraint {
  id: string;
  eventId: string;
  giverId: string;
  targetId: string;
  type: ConstraintType;
}

export interface Assignment {
  id: string;
  eventId: string;
  giverId: string;
  receiverId: string;
  deliveryStatus: DeliveryStatus;
  deliveryError: string | null;
  sentAt: Date | null;
}

export type SecretSantaDrawError =
  | 'INSUFFICIENT_PARTICIPANTS'
  | 'MAX_PARTICIPANTS_EXCEEDED'
  | 'DUPLICATE_PARTICIPANT_NAME'
  | 'SELF_CONSTRAINT'
  | 'CONFLICTING_CONSTRAINT'
  | 'RECIPROCAL_MUST_DRAW'
  | 'MULTIPLE_MUST_DRAW_GIVER'
  | 'MULTIPLE_MUST_DRAW_TARGET'
  | 'IMPOSSIBLE_DRAW';
