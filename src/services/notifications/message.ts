import type { NotificationPayload } from './types.js';

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'long',
  timeZone: 'UTC',
});

function formatEventDate(eventDate: Date): string {
  return dateFormatter.format(eventDate);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]!);
}

export function formatNotificationMessage(payload: NotificationPayload): string {
  const paragraphs = [
    `🎁 ${payload.eventName} — Resultado do Amigo Oculto`,
    `Olá, ${payload.giverName}!`,
    'O sorteio foi realizado e chegou a hora de descobrir quem você vai presentear. Guarde esse segredo! 🤫',
    `👉 Você tirou: ${payload.receiverName}`,
  ];

  if (payload.receiverWishlistImageKey) {
    paragraphs.push('📷 Foto da pessoa que você tirou abaixo.');
  }
  if (payload.eventDate) {
    paragraphs.push(`📅 Data da entrega: ${formatEventDate(payload.eventDate)}`);
  }
  if (payload.budgetInfo.trim()) {
    paragraphs.push(`💰 Valor sugerido: ${payload.budgetInfo}`);
  }
  if (payload.receiverWishlist.trim()) {
    paragraphs.push(`💡 Dica / Lista de desejos: ${payload.receiverWishlist}`);
  }
  paragraphs.push([
    '---',
    'Este e-mail é confidencial e exclusivo para você.',
    `Organizado por ${payload.organizerName}.`,
  ].join('\n'));

  return paragraphs.join('\n\n');
}

export function formatNotificationHtml(
  payload: NotificationPayload,
  photoContentId?: string,
): string {
  const paragraphs = [
    `<h1 style="font-size:24px;line-height:1.3;margin:0 0 24px;">🎁 ${escapeHtml(payload.eventName)} — Resultado do Amigo Oculto</h1>`,
    `<p style="margin:0 0 16px;">Olá, ${escapeHtml(payload.giverName)}!</p>`,
    '<p style="margin:0 0 16px;">O sorteio foi realizado e chegou a hora de descobrir quem você vai presentear. Guarde esse segredo! 🤫</p>',
    `<p style="font-size:20px;font-weight:700;margin:0 0 16px;">👉 Você tirou: ${escapeHtml(payload.receiverName)}</p>`,
  ];

  if (payload.receiverWishlistImageKey && photoContentId) {
    paragraphs.push(
      `<img src="cid:${escapeHtml(photoContentId)}" alt="Foto de ${escapeHtml(payload.receiverName)}" width="600" style="display:block;width:100%;max-width:600px;height:auto;margin:0 0 24px;border-radius:12px;">`,
    );
  }
  if (payload.eventDate) {
    paragraphs.push(
      `<p style="margin:0 0 12px;">📅 Data da entrega: ${escapeHtml(formatEventDate(payload.eventDate))}</p>`,
    );
  }
  if (payload.budgetInfo.trim()) {
    paragraphs.push(
      `<p style="margin:0 0 12px;">💰 Valor sugerido: ${escapeHtml(payload.budgetInfo)}</p>`,
    );
  }
  if (payload.receiverWishlist.trim()) {
    paragraphs.push(
      `<p style="margin:0 0 20px;">💡 Dica / Lista de desejos: ${escapeHtml(payload.receiverWishlist)}</p>`,
    );
  }

  paragraphs.push(
    `<hr style="border:0;border-top:1px solid #dddddd;margin:24px 0;"><p style="margin:0 0 8px;">Este e-mail é confidencial e exclusivo para você.</p><p style="margin:0;">Organizado por ${escapeHtml(payload.organizerName)}.</p>`,
  );

  return `<div lang="pt-BR" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#222;max-width:640px;margin:0 auto;padding:24px;">${paragraphs.join('')}</div>`;
}
