import { config } from 'dotenv';
import { resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { NeonDatabase } from '../persistence/database.js';
import { EventRepository } from '../persistence/repositories.js';
import { NotificationDispatcher } from '../services/notifications/dispatcher.js';
import { DryRunNotificationProvider } from '../services/notifications/providers/dry-run.js';
import { SmtpNotificationProvider } from '../services/notifications/providers/smtp.js';
import type { NotificationProvider } from '../services/notifications/types.js';
import { NeonS3WishlistImageStorage, WishlistImageService } from '../storage/wishlist-images.js';
import { createApiApp } from './app.js';

config({ path: [resolve(process.cwd(), '.env.local'), resolve(process.cwd(), '.env')] });

const database = new NeonDatabase();
const repository = new EventRepository(database);
const wishlistImageStorage = new NeonS3WishlistImageStorage();
const wishlistImages = new WishlistImageService(repository, wishlistImageStorage);
let smtpProvider: SmtpNotificationProvider | undefined;
const emailProvider: NotificationProvider = {
  async send(payload) {
    smtpProvider ??= SmtpNotificationProvider.fromEnvironment(wishlistImageStorage);
    return smtpProvider.send(payload);
  },
};
const dispatcher = new NotificationDispatcher(repository, {
  email: emailProvider,
  whatsapp: new DryRunNotificationProvider('whatsapp'),
});
const app = createApiApp({ repository, dispatcher, wishlistImages });
const port = Number(process.env.PORT ?? 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port');
}

const server = serve({
  fetch: app.fetch,
  hostname: '127.0.0.1',
  port,
});

server.on('error', (error) => {
  console.error('[api-server]', error);
});

console.info(`Local API listening at http://127.0.0.1:${port}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(async () => {
      await database.close();
      process.exit(0);
    });
  });
}
