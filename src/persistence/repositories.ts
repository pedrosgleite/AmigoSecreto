import type { PoolClient, QueryResultRow } from 'pg';
import { MAX_PARTICIPANTS } from '../domain/types.js';
import type {
  Assignment,
  Constraint,
  Event,
  Participant,
} from '../domain/types.js';
import type { Database } from './database.js';
import { drawSecretSanta, validateConstraints, type DrawPair } from '../domain/draw.js';
import type {
  NotificationPayload,
  NotificationRepository,
  NotificationTarget,
} from '../services/notifications/types.js';

interface EventRow extends QueryResultRow {
  id: string;
  title: string;
  organizer_name: string;
  organizer_contact: string;
  budget_info: string;
  event_date: Date;
  status: Event['status'];
}

interface ParticipantRow extends QueryResultRow {
  id: string;
  event_id: string;
  name: string;
  delivery_channel: Participant['deliveryChannel'];
  contact_value: string;
  wishlist: string;
  wishlist_image_key: string | null;
}

interface ConstraintRow extends QueryResultRow {
  id: string;
  event_id: string;
  giver_id: string;
  target_id: string;
  type: Constraint['type'];
}

interface AssignmentRow extends QueryResultRow {
  id: string;
  event_id: string;
  giver_id: string;
  receiver_id: string;
  delivery_status: Assignment['deliveryStatus'];
  delivery_error: string | null;
  sent_at: Date | null;
}

interface NotificationTargetRow extends QueryResultRow {
  assignment_id: string;
  event_name: string;
  event_date: Date | null;
  budget_info: string;
  organizer_name: string;
  giver_name: string;
  giver_contact: string;
  delivery_channel: Participant['deliveryChannel'];
  receiver_name: string;
  receiver_wishlist: string;
  receiver_wishlist_image_key: string | null;
}

export type EventRepositoryErrorCode =
  | 'EVENT_NOT_FOUND'
  | 'EVENT_NOT_EDITABLE'
  | 'PARTICIPANT_LIMIT_REACHED'
  | 'PARTICIPANT_NOT_FOUND'
  | 'PARTICIPANT_ALREADY_NOTIFIED'
  | 'CONSTRAINT_NOT_FOUND'
  | 'EVENT_NOT_DRAWN'
  | 'EVENT_ALREADY_NOTIFIED';

export class EventRepositoryError extends Error {
  constructor(public readonly code: EventRepositoryErrorCode) {
    super(code);
    this.name = 'EventRepositoryError';
  }
}

export class EventRepository implements NotificationRepository {
  constructor(private readonly database: Database) {}

  async create(event: Event): Promise<void> {
    await this.database.query(`
      INSERT INTO events (
        id, title, organizer_name, organizer_contact, budget_info, event_date, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [
      event.id,
      event.title,
      event.organizerName,
      event.organizerContact,
      event.budgetInfo,
      event.eventDate,
      event.status,
    ]);
  }

  async findById(id: string): Promise<Event | null> {
    const result = await this.database.query<EventRow>(`
      SELECT id, title, organizer_name, organizer_contact, budget_info, event_date, status
      FROM events
      WHERE id = $1
    `, [id]);
    const row = result.rows[0];

    return row ? {
      id: row.id,
      title: row.title,
      organizerName: row.organizer_name,
      organizerContact: row.organizer_contact,
      budgetInfo: row.budget_info,
      eventDate: new Date(row.event_date),
      status: row.status,
    } : null;
  }

  async participants(eventId: string): Promise<Participant[]> {
    const result = await this.database.query<ParticipantRow>(`
      SELECT id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
      FROM participants
      WHERE event_id = $1
      ORDER BY name
    `, [eventId]);

    return result.rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      name: row.name,
      deliveryChannel: row.delivery_channel,
      contactValue: row.contact_value,
      wishlist: row.wishlist,
      wishlistImageKey: row.wishlist_image_key,
    }));
  }

  async constraints(eventId: string): Promise<Constraint[]> {
    const result = await this.database.query<ConstraintRow>(`
      SELECT id, event_id, giver_id, target_id, type
      FROM constraints
      WHERE event_id = $1
    `, [eventId]);

    return result.rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      giverId: row.giver_id,
      targetId: row.target_id,
      type: row.type,
    }));
  }

  async assignments(eventId: string): Promise<Assignment[]> {
    const result = await this.database.query<AssignmentRow>(`
      SELECT id, event_id, giver_id, receiver_id, delivery_status, delivery_error, sent_at
      FROM assignments
      WHERE event_id = $1
    `, [eventId]);

    return result.rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      giverId: row.giver_id,
      receiverId: row.receiver_id,
      deliveryStatus: row.delivery_status,
      deliveryError: row.delivery_error,
      sentAt: row.sent_at ? new Date(row.sent_at) : null,
    }));
  }

  async notificationTargets(eventId: string): Promise<NotificationTarget[]> {
    const result = await this.database.query<NotificationTargetRow>(`
      SELECT
        a.id AS assignment_id,
        e.title AS event_name,
        e.event_date,
        e.budget_info,
        e.organizer_name,
        giver.name AS giver_name,
        giver.contact_value AS giver_contact,
        giver.delivery_channel,
        receiver.name AS receiver_name,
        receiver.wishlist AS receiver_wishlist,
        receiver.wishlist_image_key AS receiver_wishlist_image_key
      FROM assignments a
      JOIN events e ON e.id = a.event_id
      JOIN participants giver ON giver.id = a.giver_id AND giver.event_id = a.event_id
      JOIN participants receiver ON receiver.id = a.receiver_id AND receiver.event_id = a.event_id
      WHERE a.event_id = $1 AND a.delivery_status IN ('pending', 'failed')
      ORDER BY a.id
    `, [eventId]);

    return result.rows.map((row) => ({
      assignmentId: row.assignment_id,
      payload: {
        eventName: row.event_name,
        eventDate: row.event_date ? new Date(row.event_date) : null,
        budgetInfo: row.budget_info,
        organizerName: row.organizer_name,
        giverName: row.giver_name,
        giverContact: row.giver_contact,
        deliveryChannel: row.delivery_channel,
        receiverName: row.receiver_name,
        receiverWishlist: row.receiver_wishlist,
        receiverWishlistImageKey: row.receiver_wishlist_image_key,
      },
    }));
  }

  async updateDeliveryStatus(
    eventId: string,
    assignmentId: string,
    status: Assignment['deliveryStatus'],
    error: string | null,
    sentAt: Date | null,
  ): Promise<void> {
    const result = await this.database.query(`
      UPDATE assignments
      SET delivery_status = $3, delivery_error = $4, sent_at = $5
      WHERE event_id = $1 AND id = $2 AND delivery_status <> 'sent'
    `, [eventId, assignmentId, status, error, sentAt]);
    if (result.rowCount !== 1) {
      throw new Error(`Assignment ${assignmentId} was not updated`);
    }
  }

  async markEventNotifiedIfComplete(eventId: string): Promise<void> {
    await this.database.query(`
      UPDATE events
      SET status = 'notified'
      WHERE id = $1
        AND EXISTS (SELECT 1 FROM assignments WHERE event_id = $1)
        AND NOT EXISTS (
          SELECT 1 FROM assignments
          WHERE event_id = $1 AND delivery_status <> 'sent'
        )
    `, [eventId]);
  }

  async addParticipant(participant: Participant): Promise<void> {
    await this.database.query(`
      INSERT INTO participants (
        id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)
    `, [
      participant.id,
      participant.eventId,
      participant.name.trim(),
      participant.deliveryChannel,
      participant.contactValue,
      participant.wishlist,
      participant.wishlistImageKey,
    ]);
  }

  async wishlistImageKey(eventId: string, participantId: string): Promise<string | null> {
    const result = await this.database.query<Pick<ParticipantRow, 'wishlist_image_key'>>(`
      SELECT wishlist_image_key
      FROM participants
      WHERE event_id = $1 AND id = $2
    `, [eventId, participantId]);
    const row = result.rows[0];
    if (!row) {
      throw new Error('Participant not found in event');
    }
    return row.wishlist_image_key;
  }

  async setWishlistImageKey(
    eventId: string,
    participantId: string,
    imageKey: string | null,
  ): Promise<string | null> {
    return this.database.transaction(async (client) => {
      const current = await client.query<Pick<ParticipantRow, 'wishlist_image_key'>>(
        `SELECT wishlist_image_key FROM participants
         WHERE event_id = $1 AND id = $2 FOR UPDATE`,
        [eventId, participantId],
      );
      const row = current.rows[0];
      if (!row) {
        throw new Error('Participant not found in event');
      }

      await client.query(
        `UPDATE participants SET wishlist_image_key = $3
         WHERE event_id = $1 AND id = $2`,
        [eventId, participantId, imageKey],
      );
      return row.wishlist_image_key;
    });
  }

  async removeParticipant(eventId: string, participantId: string): Promise<void> {
    await this.database.transaction(async (client: PoolClient) => {
      await client.query(
        'DELETE FROM participants WHERE id = $1 AND event_id = $2',
        [participantId, eventId],
      );
    });
  }

  async addConstraint(constraint: Constraint): Promise<void> {
    await this.database.query(`
      INSERT INTO constraints (id, event_id, giver_id, target_id, type)
      VALUES ($1, $2, $3, $4, $5)
    `, [
      constraint.id,
      constraint.eventId,
      constraint.giverId,
      constraint.targetId,
      constraint.type,
    ]);
  }

  async removeConstraint(eventId: string, constraintId: string): Promise<void> {
    await this.database.query(
      'DELETE FROM constraints WHERE id = $1 AND event_id = $2',
      [constraintId, eventId],
    );
  }

  async addParticipantIfAllowed(participant: Participant): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [participant.eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const count = await client.query<{ count: number }>(
        'SELECT COUNT(*)::int AS count FROM participants WHERE event_id = $1',
        [participant.eventId],
      );
      if ((count.rows[0]?.count ?? 0) >= MAX_PARTICIPANTS) {
        throw new EventRepositoryError('PARTICIPANT_LIMIT_REACHED');
      }

      await client.query(`
        INSERT INTO participants (
          id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [
        participant.id,
        participant.eventId,
        participant.name.trim(),
        participant.deliveryChannel,
        participant.contactValue,
        participant.wishlist,
        participant.wishlistImageKey,
      ]);
    });
  }

  async removeParticipantIfAllowed(eventId: string, participantId: string): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const result = await client.query(
        'DELETE FROM participants WHERE id = $1 AND event_id = $2',
        [participantId, eventId],
      );
      if (result.rowCount !== 1) {
        throw new EventRepositoryError('PARTICIPANT_NOT_FOUND');
      }
    });
  }

  async updateParticipantIfAllowed(
    eventId: string,
    participantId: string,
    participant: Pick<Participant, 'name' | 'deliveryChannel' | 'contactValue' | 'wishlist'>,
  ): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const result = await client.query(`
        UPDATE participants
        SET name = $3, delivery_channel = $4, contact_value = $5, wishlist = $6
        WHERE id = $1 AND event_id = $2
      `, [
        participantId,
        eventId,
        participant.name.trim(),
        participant.deliveryChannel,
        participant.contactValue,
        participant.wishlist,
      ]);
      if (result.rowCount !== 1) {
        throw new EventRepositoryError('PARTICIPANT_NOT_FOUND');
      }
    });
  }

  async addConstraintIfAllowed(constraint: Constraint): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [constraint.eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const participantRows = await client.query<ParticipantRow>(`
        SELECT id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
        FROM participants
        WHERE event_id = $1
      `, [constraint.eventId]);
      const existingRows = await client.query<ConstraintRow>(`
        SELECT id, event_id, giver_id, target_id, type
        FROM constraints
        WHERE event_id = $1
      `, [constraint.eventId]);
      const eventParticipants: Participant[] = participantRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        name: row.name,
        deliveryChannel: row.delivery_channel,
        contactValue: row.contact_value,
        wishlist: row.wishlist,
        wishlistImageKey: row.wishlist_image_key,
      }));
      const eventConstraints: Constraint[] = existingRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        giverId: row.giver_id,
        targetId: row.target_id,
        type: row.type,
      }));

      validateConstraints(eventParticipants, [...eventConstraints, constraint]);
      await client.query(`
        INSERT INTO constraints (id, event_id, giver_id, target_id, type)
        VALUES ($1, $2, $3, $4, $5)
      `, [
        constraint.id,
        constraint.eventId,
        constraint.giverId,
        constraint.targetId,
        constraint.type,
      ]);
    });
  }

  async removeConstraintIfAllowed(eventId: string, constraintId: string): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const result = await client.query(
        'DELETE FROM constraints WHERE id = $1 AND event_id = $2',
        [constraintId, eventId],
      );
      if (result.rowCount !== 1) {
        throw new EventRepositoryError('CONSTRAINT_NOT_FOUND');
      }
    });
  }

  async updateParticipantContact(
    eventId: string,
    participantId: string,
    deliveryChannel: Participant['deliveryChannel'],
    contactValue: string,
  ): Promise<void> {
    await this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status === 'notified') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const participant = await client.query<{ id: string }>(
        'SELECT id FROM participants WHERE id = $1 AND event_id = $2',
        [participantId, eventId],
      );
      if (!participant.rows[0]) {
        throw new EventRepositoryError('PARTICIPANT_NOT_FOUND');
      }

      const sentAssignment = await client.query<{ id: string }>(`
        SELECT id FROM assignments
        WHERE event_id = $1 AND giver_id = $2 AND delivery_status = 'sent'
      `, [eventId, participantId]);
      if (sentAssignment.rows[0]) {
        throw new EventRepositoryError('PARTICIPANT_ALREADY_NOTIFIED');
      }

      await client.query(`
        UPDATE participants
        SET delivery_channel = $3, contact_value = $4
        WHERE event_id = $1 AND id = $2
      `, [eventId, participantId, deliveryChannel, contactValue]);
    });
  }

  async drawEvent(eventId: string): Promise<DrawPair[]> {
    return this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status !== 'draft') {
        throw new EventRepositoryError('EVENT_NOT_EDITABLE');
      }

      const participantRows = await client.query<ParticipantRow>(`
        SELECT id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
        FROM participants
        WHERE event_id = $1
      `, [eventId]);
      const constraintRows = await client.query<ConstraintRow>(`
        SELECT id, event_id, giver_id, target_id, type
        FROM constraints
        WHERE event_id = $1
      `, [eventId]);
      const participants: Participant[] = participantRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        name: row.name,
        deliveryChannel: row.delivery_channel,
        contactValue: row.contact_value,
        wishlist: row.wishlist,
        wishlistImageKey: row.wishlist_image_key,
      }));
      const constraints: Constraint[] = constraintRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        giverId: row.giver_id,
        targetId: row.target_id,
        type: row.type,
      }));
      const pairs = drawSecretSanta(participants, constraints);
      for (const pair of pairs) {
        await client.query(`
          INSERT INTO assignments (
            id, event_id, giver_id, receiver_id, delivery_status, delivery_error, sent_at
          ) VALUES ($1, $2, $3, $4, 'pending', NULL, NULL)
        `, [`${eventId}:${pair.giverId}`, eventId, pair.giverId, pair.receiverId]);
      }
      await client.query(
        "UPDATE events SET status = 'drawn' WHERE id = $1",
        [eventId],
      );
      return pairs;
    });
  }

  async redrawEvent(eventId: string): Promise<DrawPair[]> {
    return this.database.transaction(async (client) => {
      const event = await client.query<{ status: Event['status'] }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event.rows[0]) {
        throw new EventRepositoryError('EVENT_NOT_FOUND');
      }
      if (event.rows[0].status === 'draft') {
        throw new EventRepositoryError('EVENT_NOT_DRAWN');
      }
      if (event.rows[0].status === 'notified') {
        throw new EventRepositoryError('EVENT_ALREADY_NOTIFIED');
      }

      const sentAssignment = await client.query<{ id: string }>(`
        SELECT id FROM assignments
        WHERE event_id = $1 AND delivery_status = 'sent'
        LIMIT 1
      `, [eventId]);
      if (sentAssignment.rows[0]) {
        throw new EventRepositoryError('EVENT_ALREADY_NOTIFIED');
      }

      const participantRows = await client.query<ParticipantRow>(`
        SELECT id, event_id, name, delivery_channel, contact_value, wishlist, wishlist_image_key
        FROM participants
        WHERE event_id = $1
      `, [eventId]);
      const constraintRows = await client.query<ConstraintRow>(`
        SELECT id, event_id, giver_id, target_id, type
        FROM constraints
        WHERE event_id = $1
      `, [eventId]);
      const participants: Participant[] = participantRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        name: row.name,
        deliveryChannel: row.delivery_channel,
        contactValue: row.contact_value,
        wishlist: row.wishlist,
        wishlistImageKey: row.wishlist_image_key,
      }));
      const constraints: Constraint[] = constraintRows.rows.map((row) => ({
        id: row.id,
        eventId: row.event_id,
        giverId: row.giver_id,
        targetId: row.target_id,
        type: row.type,
      }));
      const pairs = drawSecretSanta(participants, constraints);

      await client.query('DELETE FROM assignments WHERE event_id = $1', [eventId]);
      for (const pair of pairs) {
        await client.query(`
          INSERT INTO assignments (
            id, event_id, giver_id, receiver_id, delivery_status, delivery_error, sent_at
          ) VALUES ($1, $2, $3, $4, 'pending', NULL, NULL)
        `, [`${eventId}:${pair.giverId}`, eventId, pair.giverId, pair.receiverId]);
      }
      await client.query(
        "UPDATE events SET status = 'drawn' WHERE id = $1",
        [eventId],
      );
      return pairs;
    });
  }

  async saveDrawResult(eventId: string, pairs: readonly DrawPair[]): Promise<void> {
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM assignments WHERE event_id = $1', [eventId]);

      for (const pair of pairs) {
        await client.query(`
          INSERT INTO assignments (
            id, event_id, giver_id, receiver_id,
            delivery_status, delivery_error, sent_at
          ) VALUES ($1, $2, $3, $4, 'pending', NULL, NULL)
        `, [
          `${eventId}:${pair.giverId}`,
          eventId,
          pair.giverId,
          pair.receiverId,
        ]);
      }

      await client.query(
        "UPDATE events SET status = 'drawn' WHERE id = $1",
        [eventId],
      );
    });
  }
}
