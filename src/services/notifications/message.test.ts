import { describe, expect, it, vi } from 'vitest';
import { formatNotificationHtml, formatNotificationMessage } from './message.js';
import { DryRunNotificationProvider } from './providers/dry-run.js';
import { SmtpNotificationProvider } from './providers/smtp.js';
import type { NotificationPayload } from './types.js';
import type { SendMailOptions } from 'nodemailer';
import type { SmtpTransport } from './providers/smtp.js';

const payload: NotificationPayload = {
  eventName: 'Amigo Secreto da equipe',
  eventDate: new Date('2026-12-20T12:00:00.000Z'),
  budgetInfo: 'R$ 50',
  organizerName: 'Pedro',
  giverName: 'Ana',
  giverContact: 'ana@example.com',
  deliveryChannel: 'email',
  receiverName: 'Bia',
  receiverWishlist: 'Livros',
  receiverWishlistImageKey: null,
};

describe('notification message and providers', () => {
  it('formats the requested email template with optional details', () => {
    const message = formatNotificationMessage(payload);

    expect(message).toBe([
      '🎁 Amigo Secreto da equipe — Resultado do Amigo Oculto',
      'Olá, Ana!',
      'O sorteio foi realizado e chegou a hora de descobrir quem você vai presentear. Guarde esse segredo! 🤫',
      '👉 Você tirou: Bia',
      '📅 Data da entrega: 20 de dezembro de 2026',
      '💰 Valor sugerido: R$ 50',
      '💡 Dica / Lista de desejos: Livros',
      '---\nEste e-mail é confidencial e exclusivo para você.\nOrganizado por Pedro.',
    ].join('\n\n'));
  });

  it('omits empty wishlist, date, and budget sections', () => {
    const message = formatNotificationMessage({
      ...payload,
      eventDate: null,
      budgetInfo: '',
      receiverWishlist: '',
    });

    expect(message).not.toContain('Dica / Lista de desejos');
    expect(message).not.toContain('Data da entrega');
    expect(message).not.toContain('Valor sugerido');
    expect(message).toContain('Organizado por Pedro.');
  });

  it('places the receiver photo before date and budget and escapes inserted values', () => {
    const html = formatNotificationHtml({
      ...payload,
      eventName: '<Evento & amigos>',
      receiverName: '<Bia>',
      receiverWishlistImageKey: 'wishlists/event/p2/photo.png',
    }, 'receiver-photo');

    expect(html).toContain('&lt;Evento &amp; amigos&gt;');
    expect(html).not.toContain('<Bia>');
    expect(html.indexOf('Você tirou:')).toBeLessThan(html.indexOf('<img'));
    expect(html.indexOf('<img')).toBeLessThan(html.indexOf('Data da entrega'));
    expect(html.indexOf('Data da entrega')).toBeLessThan(html.indexOf('Valor sugerido'));
    expect(html).toContain('src="cid:receiver-photo"');
    expect(html).toContain('max-width:600px');
  });

  it('mentions the receiver photo in the text fallback when present', () => {
    const message = formatNotificationMessage({
      ...payload,
      receiverWishlistImageKey: 'wishlists/event/p2/photo.png',
    });

    expect(message).toContain('📷 Foto da pessoa que você tirou abaixo.');
  });

  it('sends email using the SMTP transport and formatted message', async () => {
    const sendMail = vi.fn(async (_options: SendMailOptions) => ({
      accepted: ['ana@example.com'],
    }));
    const provider = new SmtpNotificationProvider(
      { sendMail } satisfies SmtpTransport,
      'Amigo Secreto <noreply@example.com>',
    );

    await expect(provider.send(payload)).resolves.toEqual({ success: true });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'Amigo Secreto <noreply@example.com>',
      to: 'ana@example.com',
      subject: '🎁 Amigo Secreto da equipe — Resultado do Amigo Oculto',
      text: formatNotificationMessage(payload),
      html: formatNotificationHtml(payload),
    });
  });

  it('sets the requested sender display name separately from the sender address', async () => {
    const sendMail = vi.fn(async (_options: SendMailOptions) => ({
      accepted: ['ana@example.com'],
    }));
    const provider = new SmtpNotificationProvider(
      { sendMail } satisfies SmtpTransport,
      'noreply@example.com',
      "Amigos do Panda's",
    );

    await provider.send(payload);

    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: { name: "Amigos do Panda's", address: 'noreply@example.com' },
    }));
  });

  it('attaches the receiver image to the email', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const sendMail = vi.fn(async (_options: SendMailOptions) => ({
      accepted: ['ana@example.com'],
    }));
    const imageStorage = {
      get: vi.fn(async () => ({ bytes, contentType: 'image/png' as const })),
    };
    const provider = new SmtpNotificationProvider(
      { sendMail } satisfies SmtpTransport,
      'noreply@example.com',
      '',
      imageStorage,
    );

    await provider.send({
      ...payload,
      receiverWishlistImageKey: 'wishlists/event/p2/photo.png',
    });

    expect(imageStorage.get).toHaveBeenCalledWith('wishlists/event/p2/photo.png');
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      attachments: [{
        filename: 'foto-de-quem-voce-tirou.png',
        content: Buffer.from(bytes),
        contentType: 'image/png',
        contentDisposition: 'inline',
        cid: 'receiver-photo',
      }],
      html: expect.stringContaining('src="cid:receiver-photo"'),
    }));
  });

  it('does not report success when the SMTP server rejects the recipient', async () => {
    const provider = new SmtpNotificationProvider(
      { sendMail: async () => ({ accepted: [] }) },
      'noreply@example.com',
    );

    await expect(provider.send(payload)).resolves.toEqual({
      success: false,
      error: 'SMTP server did not accept the recipient',
    });
  });

  it('dry-runs without logging recipient or secret assignment', async () => {
    const log = vi.fn();
    const provider = new DryRunNotificationProvider('whatsapp', log);

    await expect(provider.send({
      ...payload,
      deliveryChannel: 'whatsapp',
      giverContact: '+5524999999999',
    })).resolves.toEqual({ success: true, simulated: true });

    expect(log).toHaveBeenCalledWith(
      '[dry-run] whatsapp notification simulated; recipient and message redacted.',
    );
    expect(log.mock.calls[0]?.[0]).not.toContain('Bia');
    expect(log.mock.calls[0]?.[0]).not.toContain('+5524999999999');
  });
});
