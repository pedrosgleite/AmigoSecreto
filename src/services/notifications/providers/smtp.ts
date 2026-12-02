import { config } from 'dotenv';
import { resolve } from 'node:path';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import type { NotificationPayload, NotificationProvider } from '../types.js';
import { formatNotificationHtml, formatNotificationMessage } from '../message.js';
import type { WishlistImageStorage } from '../../../storage/wishlist-images.js';

config({ path: [resolve(process.cwd(), '.env.local'), resolve(process.cwd(), '.env')] });

interface SmtpSendResult {
  accepted: Array<string | { address: string }>;
}

export interface SmtpTransport {
  sendMail(options: SendMailOptions): Promise<SmtpSendResult>;
}

export class SmtpNotificationProvider implements NotificationProvider {
  constructor(
    private readonly transport: SmtpTransport,
    private readonly from: string,
    private readonly fromName = '',
    private readonly imageStorage?: Pick<WishlistImageStorage, 'get'>,
  ) {
    if (!from.trim()) {
      throw new Error('SMTP_FROM must be configured');
    }
  }

  static fromEnvironment(
    imageStorage?: Pick<WishlistImageStorage, 'get'>,
  ): SmtpNotificationProvider {
    const host = process.env.SMTP_HOST;
    const from = process.env.SMTP_FROM;
    const fromName = process.env.SMTP_FROM_NAME ?? '';
    const portText = process.env.SMTP_PORT ?? '587';
    const port = Number(portText);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;

    if (!host || !from) {
      throw new Error('SMTP_HOST and SMTP_FROM must be configured');
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be a valid TCP port');
    }
    if (Boolean(user) !== Boolean(pass)) {
      throw new Error('SMTP_USER and SMTP_PASS must be configured together');
    }

    const transport = nodemailer.createTransport({
      host,
      port,
      secure: process.env.SMTP_SECURE === 'true' || (process.env.SMTP_SECURE !== 'false' && port === 465),
      ...(user && pass ? { auth: { user, pass } } : {}),
    });

    return new SmtpNotificationProvider(transport, from, fromName, imageStorage);
  }

  async send(payload: NotificationPayload): Promise<{ success: boolean; error?: string }> {
    if (payload.deliveryChannel !== 'email') {
      throw new Error('SMTP provider only supports email notifications');
    }

    const image = payload.receiverWishlistImageKey
      ? await this.getWishlistImageAttachment(payload.receiverWishlistImageKey)
      : null;
    const result = await this.transport.sendMail({
      from: this.fromName.trim()
        ? { name: this.fromName.trim(), address: this.from }
        : this.from,
      to: payload.giverContact,
      subject: `🎁 ${payload.eventName} — Resultado do Amigo Oculto`,
      text: formatNotificationMessage(payload),
      html: formatNotificationHtml(payload, image ? 'receiver-photo' : undefined),
      ...(image ? { attachments: [image] } : {}),
    });

    const recipientAccepted = result.accepted.some((recipient) =>
      (typeof recipient === 'string' ? recipient : recipient.address).toLowerCase()
      === payload.giverContact.toLowerCase(),
    );
    if (!recipientAccepted) {
      return { success: false, error: 'SMTP server did not accept the recipient' };
    }

    return { success: true };
  }

  private async getWishlistImageAttachment(key: string) {
    if (!this.imageStorage) {
      throw new Error('Wishlist image storage is not configured');
    }

    const image = await this.imageStorage.get(key);
    const extension = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    }[image.contentType];

    return {
      filename: `foto-de-quem-voce-tirou.${extension}`,
      content: Buffer.from(image.bytes),
      contentType: image.contentType,
      contentDisposition: 'inline',
      cid: 'receiver-photo',
    };
  }
}
