import { afterEach, describe, expect, it } from 'vitest';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';
import type { Database } from './database.js';
import { EventRepository, EventRepositoryError } from './repositories.js';
import type { Constraint, Event, Participant } from '../domain/types.js';

let database: FakeDatabase | null = null;

afterEach(() => {
  database = null;
});

class FakeDatabase implements Database {
  queryCalls: Array<{ text: string; values: readonly unknown[] }> = [];
  transactionCalls: Array<{ text: string; values: unknown[] }>[] = [];
  transactionResponseRows: QueryResultRow[][] = [];
  responseRows: QueryResultRow[] = [];

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.queryCalls.push({ text, values });
    const rows = this.responseRows as Row[];
    this.responseRows = [];
    return {
      command: 'SELECT',
      rowCount: text.trimStart().startsWith('UPDATE assignments') ? 1 : rows.length,
      oid: 0,
      fields: [],
      rows,
    };
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    this.transactionCalls.push(queries);
    const client = {
      query: async <Row extends QueryResultRow = QueryResultRow>(
        text: string,
        values: unknown[] = [],
      ): Promise<QueryResult<Row>> => {
        queries.push({ text, values });
        const rows = (this.transactionResponseRows.shift() ?? []) as Row[];
        return {
          command: 'SELECT',
          rowCount: rows.length,
          oid: 0,
          fields: [],
          rows,
        };
      },
    } as unknown as PoolClient;
    return work(client);
  }
}

function createFixture() {
  database = new FakeDatabase();
  const repository = new EventRepository(database);
  const event: Event = {
    id: 'event-1',
    title: 'Amigo do escritorio',
    organizerName: 'Pedro',
    organizerContact: 'pedro@example.com',
    budgetInfo: 'R$ 50',
    eventDate: new Date('2026-12-20T12:00:00.000Z'),
    status: 'draft',
  };
  const participants: Participant[] = ['Ana', 'Bia', 'Caio'].map((name, index) => ({
    id: `p${index + 1}`,
    eventId: event.id,
    name,
    deliveryChannel: 'email',
    contactValue: `${name.toLowerCase()}@example.com`,
    wishlist: '',
    wishlistImageKey: null,
  }));
  return { repository, event, participants };
}

describe('EventRepository', () => {
  it('persiste evento com valores parametrizados', async () => {
    const { repository, event } = createFixture();

    await repository.create(event);

    expect(database?.queryCalls[0]?.text).toContain('INSERT INTO events');
    expect(database?.queryCalls[0]?.values).toEqual([
      event.id,
      event.title,
      event.organizerName,
      event.organizerContact,
      event.budgetInfo,
      event.eventDate,
      event.status,
    ]);
  });

  it('lê e converte campos do evento e participantes', async () => {
    const { repository, event, participants } = createFixture();
    database!.responseRows = [{
      id: event.id,
      title: event.title,
      organizer_name: event.organizerName,
      organizer_contact: event.organizerContact,
      budget_info: event.budgetInfo,
      event_date: event.eventDate,
      status: event.status,
    }];

    expect(await repository.findById(event.id)).toEqual(event);

    database!.responseRows = participants.map((participant) => ({
      id: participant.id,
      event_id: participant.eventId,
      name: participant.name,
      delivery_channel: participant.deliveryChannel,
      contact_value: participant.contactValue,
      wishlist: participant.wishlist,
      wishlist_image_key: participant.wishlistImageKey,
    }));
    expect(await repository.participants(event.id)).toEqual(participants);
  });

  it('salva participante com nome normalizado', async () => {
    const { repository, participants } = createFixture();

    await repository.addParticipant({
      ...participants[0]!,
      id: 'p4',
      name: ' Ana ',
    });

    expect(database?.queryCalls[0]?.values).toEqual([
      'p4', 'event-1', 'Ana', 'email', 'ana@example.com', '', null,
    ]);
  });

  it('atualiza dados do participante somente durante o rascunho', async () => {
    const { repository } = createFixture();
    database!.transactionResponseRows = [[{ status: 'draft' }], [{ id: 'p1' }]];

    await repository.updateParticipantIfAllowed('event-1', 'p1', {
      name: ' Ana Atualizada ',
      deliveryChannel: 'email',
      contactValue: 'ana+novo@example.com',
      wishlist: 'Livros',
    });

    expect(database?.transactionCalls[0]?.[1]?.text).toContain(
      'UPDATE participants',
    );
    expect(database?.transactionCalls[0]?.[1]?.values).toEqual([
      'p1',
      'event-1',
      'Ana Atualizada',
      'email',
      'ana+novo@example.com',
      'Livros',
    ]);

    database!.transactionResponseRows = [[{ status: 'drawn' }]];
    await expect(repository.updateParticipantIfAllowed('event-1', 'p1', {
      name: 'Ana',
      deliveryChannel: 'email',
      contactValue: 'ana@example.com',
      wishlist: '',
    })).rejects.toMatchObject({ code: 'EVENT_NOT_EDITABLE' });
  });

  it('salva e remove regras por evento', async () => {
    const { repository } = createFixture();
    const cannot: Constraint = {
      id: 'c1',
      eventId: 'event-1',
      giverId: 'p1',
      targetId: 'p2',
      type: 'cannot_draw',
    };
    const must: Constraint = {
      id: 'c2',
      eventId: 'event-1',
      giverId: 'p2',
      targetId: 'p3',
      type: 'must_draw',
    };

    await repository.addConstraint(cannot);
    await repository.addConstraint(must);
    await repository.removeConstraint('event-1', 'c1');

    expect(database?.queryCalls).toHaveLength(3);
    expect(database?.queryCalls[2]?.values).toEqual(['c1', 'event-1']);
  });

  it('substitui sorteio e status dentro da mesma transacao', async () => {
    const { repository } = createFixture();

    await repository.saveDrawResult('event-1', [
      { giverId: 'p1', receiverId: 'p2' },
      { giverId: 'p2', receiverId: 'p3' },
      { giverId: 'p3', receiverId: 'p1' },
    ]);

    const queries = database?.transactionCalls[0];
    expect(queries).toHaveLength(5);
    expect(queries?.[0]?.text).toContain('DELETE FROM assignments');
    expect(queries?.slice(1, 4).every(({ text }) =>
      text.includes('INSERT INTO assignments'),
    )).toBe(true);
    expect(queries?.[4]?.text).toContain("status = 'drawn'");
  });

  it('refaz sorteio atomicamente apenas enquanto nenhum resultado foi enviado', async () => {
    const { repository, participants } = createFixture();
    database!.transactionResponseRows = [
      [{ status: 'drawn' }],
      [],
      participants.map((participant) => ({
        id: participant.id,
        event_id: participant.eventId,
        name: participant.name,
        delivery_channel: participant.deliveryChannel,
        contact_value: participant.contactValue,
        wishlist: participant.wishlist,
        wishlist_image_key: participant.wishlistImageKey,
      })),
      [],
    ];

    await expect(repository.redrawEvent('event-1')).resolves.toHaveLength(3);

    const queries = database?.transactionCalls[0];
    expect(queries?.[0]?.text).toContain('FOR UPDATE');
    expect(queries?.[1]?.text).toContain("delivery_status = 'sent'");
    expect(queries?.[4]?.text).toContain('DELETE FROM assignments');
    expect(queries?.[8]?.text).toContain("status = 'drawn'");
  });

  it('bloqueia refazer sorteio se algum resultado ja foi enviado', async () => {
    const { repository } = createFixture();
    database!.transactionResponseRows = [
      [{ status: 'drawn' }],
      [{ id: 'event-1:p1' }],
    ];

    await expect(repository.redrawEvent('event-1')).rejects.toMatchObject({
      code: 'EVENT_ALREADY_NOTIFIED',
    });
    expect(database?.transactionCalls[0]).toHaveLength(2);
  });

  it('remove participante em transacao e delega remocao dependente ao banco', async () => {
    const { repository } = createFixture();

    await repository.removeParticipant('event-1', 'p1');

    expect(database?.transactionCalls[0]?.[0]?.text).toContain(
      'DELETE FROM participants',
    );
  });

  it('seleciona somente entregas pendentes ou falhas para notificacao', async () => {
    const { repository } = createFixture();
    database!.responseRows = [{
      assignment_id: 'a1',
      event_name: 'Amigo do escritorio',
      event_date: null,
      budget_info: '',
      organizer_name: 'Pedro',
      giver_name: 'Ana',
      giver_contact: 'ana@example.com',
      delivery_channel: 'email',
      receiver_name: 'Bia',
      receiver_wishlist: '',
      receiver_wishlist_image_key: 'wishlists/event-1/p2/photo.png',
    }];

    const targets = await repository.notificationTargets('event-1');

    expect(database?.queryCalls[0]?.text).toContain(
      "a.delivery_status IN ('pending', 'failed')",
    );
    expect(targets[0]?.payload).toMatchObject({
      eventName: 'Amigo do escritorio',
      eventDate: null,
      organizerName: 'Pedro',
      receiverWishlistImageKey: 'wishlists/event-1/p2/photo.png',
    });
  });

  it('atualiza status individual e finaliza evento apenas quando tudo foi enviado', async () => {
    const { repository } = createFixture();

    await repository.updateDeliveryStatus('event-1', 'a1', 'sent', null, new Date());
    await repository.markEventNotifiedIfComplete('event-1');

    expect(database?.queryCalls[0]?.text).toContain(
      "delivery_status <> 'sent'",
    );
    expect(database?.queryCalls[1]?.text).toContain(
      "SET status = 'notified'",
    );
    expect(database?.queryCalls[1]?.text).toContain(
      "delivery_status <> 'sent'",
    );
  });
});
