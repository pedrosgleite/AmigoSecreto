import { describe, expect, it } from 'vitest';
import type { Participant } from './types.js';
import {
  e164PhoneSchema,
  emailSchema,
  validateParticipantCount,
  validateParticipantContact,
  validateUniqueParticipantNames,
} from './validators.js';

function participant(id: string, name = `Pessoa ${id}`): Participant {
  return {
    id,
    eventId: 'event-1',
    name,
    deliveryChannel: 'email',
    contactValue: `${id}@example.com`,
    wishlist: '',
    wishlistImageKey: null,
  };
}

describe('validadores de contato', () => {
  it('aceita e-mail valido', () => {
    expect(emailSchema.safeParse('organizador@example.com').success).toBe(true);
  });

  it('rejeita e-mail invalido', () => {
    expect(emailSchema.safeParse('email-invalido').success).toBe(false);
  });

  it('aceita telefone E.164 valido', () => {
    expect(e164PhoneSchema.safeParse('+5524999999999').success).toBe(true);
  });

  it('rejeita telefone fora do padrao E.164', () => {
    expect(e164PhoneSchema.safeParse('24999999999').success).toBe(false);
  });

  it('valida o contato de acordo com o canal', () => {
    expect(validateParticipantContact('email', 'pessoa@example.com').success).toBe(true);
    expect(validateParticipantContact('whatsapp', '+5524999999999').success).toBe(true);
    expect(validateParticipantContact('whatsapp', '24999999999').success).toBe(false);
  });
});

describe('validadores de participantes', () => {
  it('aceita de 3 a 50 participantes', () => {
    expect(validateParticipantCount([participant('1'), participant('2'), participant('3')])).toBe(true);
    expect(validateParticipantCount(Array.from({ length: 50 }, (_, index) => participant(String(index)))))
      .toBe(true);
  });

  it('rejeita menos de 3 ou mais de 50 participantes', () => {
    expect(validateParticipantCount([participant('1'), participant('2')])).toBe(false);
    expect(validateParticipantCount(Array.from({ length: 51 }, (_, index) => participant(String(index)))))
      .toBe(false);
  });

  it('rejeita nomes duplicados ignorando espacos e caixa', () => {
    expect(validateUniqueParticipantNames([
      participant('1', 'Ana'),
      participant('2', '  ANA  '),
      participant('3', 'Bia'),
    ])).toBe(false);
  });

  it('aceita nomes unicos', () => {
    expect(validateUniqueParticipantNames([
      participant('1', 'Ana'),
      participant('2', 'Bia'),
      participant('3', 'Caio'),
    ])).toBe(true);
  });
});
