import { z } from 'zod';
import { MAX_PARTICIPANTS, MIN_PARTICIPANTS, type Participant } from './types.js';

export const emailSchema = z.email();
export const e164PhoneSchema = z.string().regex(
  /^\+[1-9]\d{7,14}$/,
  'Telefone deve estar no formato internacional E.164',
);

export const participantContactSchema = z.discriminatedUnion('deliveryChannel', [
  z.object({
    deliveryChannel: z.literal('email'),
    contactValue: emailSchema,
  }),
  z.object({
    deliveryChannel: z.literal('whatsapp'),
    contactValue: e164PhoneSchema,
  }),
]);

export function validateParticipantContact(
  deliveryChannel: Participant['deliveryChannel'],
  contactValue: string,
) {
  return participantContactSchema.safeParse({ deliveryChannel, contactValue });
}

export function validateParticipantCount(participants: readonly Participant[]): boolean {
  return participants.length >= MIN_PARTICIPANTS
    && participants.length <= MAX_PARTICIPANTS;
}

export function validateUniqueParticipantNames(participants: readonly Participant[]): boolean {
  const names = participants.map(({ name }) => name.trim().toLocaleLowerCase());
  return names.every((name) => name.length > 0)
    && new Set(names).size === names.length;
}
