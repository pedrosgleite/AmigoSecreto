import { randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from '@hono/node-server/serve-static';
import { z } from 'zod';
import {
  EventRepository,
  EventRepositoryError,
} from '../persistence/repositories.js';
import { SecretSantaDrawException } from '../domain/draw.js';
import { e164PhoneSchema, participantContactSchema } from '../domain/validators.js';
import type { Constraint, Event, Participant } from '../domain/types.js';
import {
  NotificationDispatchError,
  NotificationDispatcher,
} from '../services/notifications/dispatcher.js';
import {
  MAX_WISHLIST_IMAGE_BYTES,
  WishlistImageService,
  WishlistImageValidationError,
} from '../storage/wishlist-images.js';

const eventSchema = z.object({
  title: z.string().trim().min(1).max(200),
  organizerName: z.string().trim().min(1).max(200),
  organizerContact: z.union([z.email(), e164PhoneSchema]),
  budgetInfo: z.string().max(500),
  eventDate: z.iso.datetime().transform((value) => new Date(value)),
});

const participantSchema = z.object({
  name: z.string().trim().min(1).max(200),
  wishlist: z.string().max(2000).default(''),
}).and(participantContactSchema);

const constraintSchema = z.object({
  giverId: z.string().min(1),
  targetId: z.string().min(1),
  type: z.enum(['cannot_draw', 'must_draw']),
});

type ApiRepository = Pick<
  EventRepository,
  | 'create'
  | 'findById'
  | 'participants'
  | 'constraints'
  | 'assignments'
  | 'addParticipantIfAllowed'
  | 'removeParticipantIfAllowed'
  | 'updateParticipantIfAllowed'
  | 'addConstraintIfAllowed'
  | 'removeConstraintIfAllowed'
  | 'updateParticipantContact'
  | 'drawEvent'
  | 'redrawEvent'
>;

interface ApiDependencies {
  repository: ApiRepository;
  dispatcher: NotificationDispatcher;
  wishlistImages?: Pick<WishlistImageService, 'upload' | 'remove'>;
}

function invalidBody(context: Context, issues: z.ZodIssue[]) {
  return context.json({ error: 'INVALID_BODY', issues }, 400);
}

async function parseBody<T extends z.ZodType>(
  context: Context,
  schema: T,
): Promise<z.infer<T> | Response> {
  let body: unknown;
  try {
    body = await context.req.json();
  } catch {
    return context.json({ error: 'INVALID_JSON' }, 400);
  }
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : invalidBody(context, parsed.error.issues);
}

function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}

function errorResponse(context: Context, error: unknown): Response {
  if (error instanceof WishlistImageValidationError) {
    const status = error.code === 'IMAGE_TOO_LARGE' ? 413
      : error.code === 'INVALID_IMAGE_TYPE' ? 415
        : 400;
    return context.json({ error: error.code }, status);
  }
  if (error instanceof EventRepositoryError) {
    const status = error.code === 'EVENT_NOT_FOUND'
      || error.code === 'PARTICIPANT_NOT_FOUND'
      || error.code === 'CONSTRAINT_NOT_FOUND'
      ? 404
      : 409;
    return context.json({ error: error.code }, status);
  }
  if (error instanceof SecretSantaDrawException) {
    return context.json({ error: error.code }, 422);
  }
  if (error instanceof NotificationDispatchError) {
    return context.json({ error: error.code }, 409);
  }
  if (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && error.code === '23505'
  ) {
    return context.json({ error: 'DUPLICATE_VALUE' }, 409);
  }
  throw error;
}

export function createApiApp({ repository, dispatcher, wishlistImages }: ApiDependencies) {
  const app = new Hono();
  const activeEventOperations = new Set<string>();

  const runExclusive = async (
    eventId: string,
    context: Context,
    operation: () => Promise<Response>,
  ): Promise<Response> => {
    if (activeEventOperations.has(eventId)) {
      return context.json({ error: 'EVENT_OPERATION_IN_PROGRESS' }, 409);
    }
    activeEventOperations.add(eventId);
    try {
      return await operation();
    } finally {
      activeEventOperations.delete(eventId);
    }
  };

  app.onError((error, context) => {
    try {
      return errorResponse(context, error);
    } catch (unhandled) {
      console.error('[api]', unhandled);
      return context.json({ error: 'INTERNAL_ERROR' }, 500);
    }
  });

  app.get('/health', (context) => context.json({ status: 'ok' }));

  app.post('/events', async (context) => {
    const body = await parseBody(context, eventSchema);
    if (isResponse(body)) return body;

    const event: Event = {
      id: randomUUID(),
      ...body,
      status: 'draft',
    };
    await repository.create(event);
    return context.json(event, 201);
  });

  app.get('/events/:id', async (context) => {
    const eventId = context.req.param('id');
    const event = await repository.findById(eventId);
    if (!event) return context.json({ error: 'EVENT_NOT_FOUND' }, 404);

    const [participants, constraints, assignments] = await Promise.all([
      repository.participants(eventId),
      repository.constraints(eventId),
      repository.assignments(eventId),
    ]);
    return context.json({
      event,
      participants,
      constraints,
      assignments: assignments.map((assignment) => ({
        id: assignment.id,
        giverId: assignment.giverId,
        deliveryStatus: assignment.deliveryStatus,
        deliveryError: assignment.deliveryError,
        sentAt: assignment.sentAt,
      })),
    });
  });

  app.post('/events/:id/participants', async (context) => {
    const body = await parseBody(context, participantSchema);
    if (isResponse(body)) return body;
    const participant: Participant = {
      id: randomUUID(),
      eventId: context.req.param('id'),
      ...body,
      wishlistImageKey: null,
    };
    await repository.addParticipantIfAllowed(participant);
    return context.json(participant, 201);
  });

  app.patch('/events/:id/participants/:participantId', async (context) => {
    const body = await parseBody(context, participantSchema);
    if (isResponse(body)) return body;
    await repository.updateParticipantIfAllowed(
      context.req.param('id'),
      context.req.param('participantId'),
      body,
    );
    return context.body(null, 204);
  });

  app.put(
    '/events/:id/participants/:participantId/wishlist-image',
    bodyLimit({
      maxSize: MAX_WISHLIST_IMAGE_BYTES,
      onError: (context) => context.json({ error: 'IMAGE_TOO_LARGE' }, 413),
    }),
    async (context) => {
      if (!wishlistImages) {
        return context.json({ error: 'IMAGE_STORAGE_UNAVAILABLE' }, 503);
      }

      const contentType = context.req.header('content-type')
        ?.split(';', 1)[0]
        ?.trim()
        .toLowerCase() ?? '';
      const bytes = new Uint8Array(await context.req.arrayBuffer());
      const result = await wishlistImages.upload(
        context.req.param('id'),
        context.req.param('participantId'),
        { bytes, contentType },
      );
      return context.json({ url: result.url }, 201);
    },
  );

  app.delete('/events/:id/participants/:participantId/wishlist-image', async (context) => {
    if (!wishlistImages) {
      return context.json({ error: 'IMAGE_STORAGE_UNAVAILABLE' }, 503);
    }

    await wishlistImages.remove(
      context.req.param('id'),
      context.req.param('participantId'),
    );
    return context.body(null, 204);
  });

  app.delete('/events/:id/participants/:participantId', async (context) => {
    await repository.removeParticipantIfAllowed(
      context.req.param('id'),
      context.req.param('participantId'),
    );
    return context.body(null, 204);
  });

  app.post('/events/:id/constraints', async (context) => {
    const body = await parseBody(context, constraintSchema);
    if (isResponse(body)) return body;
    const constraint: Constraint = {
      id: randomUUID(),
      eventId: context.req.param('id'),
      ...body,
    };
    await repository.addConstraintIfAllowed(constraint);
    return context.json(constraint, 201);
  });

  app.delete('/events/:id/constraints/:constraintId', async (context) => {
    await repository.removeConstraintIfAllowed(
      context.req.param('id'),
      context.req.param('constraintId'),
    );
    return context.body(null, 204);
  });

  app.patch('/events/:id/participants/:participantId/contact', async (context) => {
    const body = await parseBody(context, participantContactSchema);
    if (isResponse(body)) return body;
    await repository.updateParticipantContact(
      context.req.param('id'),
      context.req.param('participantId'),
      body.deliveryChannel,
      body.contactValue,
    );
    return context.json({ updated: true });
  });

  app.post('/events/:id/draw', async (context) => {
    const eventId = context.req.param('id');
    return runExclusive(eventId, context, async () => {
      const pairs = await repository.drawEvent(eventId);
      return context.json({ status: 'drawn', assignmentsCount: pairs.length });
    });
  });

  app.post('/events/:id/redraw', async (context) => {
    const eventId = context.req.param('id');
    return runExclusive(eventId, context, async () => {
      const pairs = await repository.redrawEvent(eventId);
      return context.json({ status: 'drawn', assignmentsCount: pairs.length });
    });
  });

  app.post('/events/:id/notify', async (context) => {
    const eventId = context.req.param('id');
    return runExclusive(eventId, context, async () => {
      const event = await repository.findById(eventId);
      if (!event) return context.json({ error: 'EVENT_NOT_FOUND' }, 404);
      if (event.status === 'draft') {
        return context.json({ error: 'EVENT_NOT_DRAWN' }, 409);
      }
      return context.json(await dispatcher.dispatch(event.id));
    });
  });

  app.post('/events/:id/assignments/:assignmentId/resend', async (context) => {
    const eventId = context.req.param('id');
    return runExclusive(eventId, context, async () => {
      const event = await repository.findById(eventId);
      if (!event) return context.json({ error: 'EVENT_NOT_FOUND' }, 404);
      if (event.status === 'draft') {
        return context.json({ error: 'EVENT_NOT_DRAWN' }, 409);
      }
      return context.json(await dispatcher.resend(
        event.id,
        context.req.param('assignmentId'),
      ));
    });
  });

  app.use('*', serveStatic({ root: './public' }));

  return app;
}
