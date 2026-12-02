import { describe, expect, it } from 'vitest';
import {
  drawSecretSanta,
  SecretSantaDrawException,
  validateConstraints,
} from './draw.js';
import type { Constraint, Participant } from './types.js';

function participants(count: number): Participant[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    eventId: 'event-1',
    name: `Pessoa ${index + 1}`,
    deliveryChannel: 'email',
    contactValue: `p${index + 1}@example.com`,
    wishlist: '',
    wishlistImageKey: null,
  }));
}

function constraint(
  giverId: string,
  targetId: string,
  type: Constraint['type'],
): Constraint {
  return {
    id: `${giverId}-${targetId}-${type}`,
    eventId: 'event-1',
    giverId,
    targetId,
    type,
  };
}

function expectDrawError(
  action: () => unknown,
  code: InstanceType<typeof SecretSantaDrawException>['code'],
) {
  try {
    action();
    throw new Error('Expected draw to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(SecretSantaDrawException);
    expect((error as SecretSantaDrawException).code).toBe(code);
  }
}

describe('drawSecretSanta limites', () => {
  it('falha com menos de 3 participantes', () => {
    expectDrawError(
      () => drawSecretSanta(participants(2), []),
      'INSUFFICIENT_PARTICIPANTS',
    );
  });

  it('falha com mais de 50 participantes', () => {
    expectDrawError(
      () => drawSecretSanta(participants(51), []),
      'MAX_PARTICIPANTS_EXCEEDED',
    );
  });

  it('falha com nomes duplicados', () => {
    const values = participants(3);
    values[1]!.name = ' pessoa 1 ';
    expectDrawError(
      () => drawSecretSanta(values, []),
      'DUPLICATE_PARTICIPANT_NAME',
    );
  });
});

describe('validateConstraints', () => {
  it('rejeita auto-regra', () => {
    expectDrawError(
      () => validateConstraints(participants(3), [constraint('p1', 'p1', 'cannot_draw')]),
      'SELF_CONSTRAINT',
    );
  });

  it('rejeita dois must_draw para o mesmo giver', () => {
    expectDrawError(
      () => validateConstraints(participants(4), [
        constraint('p1', 'p2', 'must_draw'),
        constraint('p1', 'p3', 'must_draw'),
      ]),
      'MULTIPLE_MUST_DRAW_GIVER',
    );
  });

  it('rejeita dois must_draw para o mesmo alvo', () => {
    expectDrawError(
      () => validateConstraints(participants(4), [
        constraint('p1', 'p3', 'must_draw'),
        constraint('p2', 'p3', 'must_draw'),
      ]),
      'MULTIPLE_MUST_DRAW_TARGET',
    );
  });

  it('permite encadear combinacoes obrigatorias entre participantes', () => {
    const pairs = drawSecretSanta(participants(3), [
      constraint('p1', 'p2', 'must_draw'),
      constraint('p2', 'p3', 'must_draw'),
    ]);

    expect(pairs).toEqual([
      { giverId: 'p1', receiverId: 'p2' },
      { giverId: 'p2', receiverId: 'p3' },
      { giverId: 'p3', receiverId: 'p1' },
    ]);
  });

  it('rejeita combinacoes obrigatorias reciprocas', () => {
    expectDrawError(
      () => validateConstraints(participants(3), [
        constraint('p1', 'p2', 'must_draw'),
        constraint('p2', 'p1', 'must_draw'),
      ]),
      'RECIPROCAL_MUST_DRAW',
    );
  });

  it('rejeita must_draw e cannot_draw no mesmo par', () => {
    expectDrawError(
      () => validateConstraints(participants(3), [
        constraint('p1', 'p2', 'must_draw'),
        constraint('p1', 'p2', 'cannot_draw'),
      ]),
      'CONFLICTING_CONSTRAINT',
    );
  });
});

describe('drawSecretSanta sorteio', () => {
  it('respeita must_draw e cannot_draw em sorteios repetidos', () => {
    for (let run = 0; run < 20; run += 1) {
      const pairs = drawSecretSanta(participants(8), [
        constraint('p1', 'p4', 'must_draw'),
        constraint('p2', 'p1', 'cannot_draw'),
      ], () => Math.random());

      expect(pairs).toHaveLength(8);
      expect(pairs.find(({ giverId }) => giverId === 'p1')?.receiverId).toBe('p4');
      expect(pairs.find(({ giverId }) => giverId === 'p2')?.receiverId).not.toBe('p1');
      for (const pair of pairs) {
        expect(pair.giverId).not.toBe(pair.receiverId);
      }
    }
  });

  it('detecta grafo direto impossivel', () => {
    const values = participants(3);
    expectDrawError(
      () => drawSecretSanta(values, [
        constraint('p1', 'p2', 'cannot_draw'),
        constraint('p1', 'p3', 'cannot_draw'),
      ]),
      'IMPOSSIBLE_DRAW',
    );
  });

  it('detecta impossibilidade por efeito cascata', () => {
    const values = participants(4);
    expectDrawError(
      () => drawSecretSanta(values, [
        constraint('p1', 'p2', 'cannot_draw'),
        constraint('p1', 'p3', 'cannot_draw'),
        constraint('p2', 'p1', 'cannot_draw'),
        constraint('p2', 'p3', 'cannot_draw'),
        constraint('p2', 'p4', 'cannot_draw'),
      ]),
      'IMPOSSIBLE_DRAW',
    );
  });

  it('conclui com 50 participantes e regras densas em menos de 50ms', () => {
    const values = participants(50);
    const rules: Constraint[] = [];

    for (let giver = 0; giver < values.length; giver += 1) {
      rules.push(constraint(
        values[giver]!.id,
        values[(giver + 1) % values.length]!.id,
        'cannot_draw',
      ));
    }
    rules.push(constraint('p1', 'p25', 'must_draw'));

    const startedAt = performance.now();
    const pairs = drawSecretSanta(values, rules);
    const elapsed = performance.now() - startedAt;

    expect(pairs).toHaveLength(50);
    expect(pairs.find(({ giverId }) => giverId === 'p1')?.receiverId).toBe('p25');
    expect(elapsed).toBeLessThan(50);
  });
});
