import {
  MAX_PARTICIPANTS,
  MIN_PARTICIPANTS,
  type Constraint,
  type Participant,
  type SecretSantaDrawError,
} from './types.js';

export interface DrawPair {
  giverId: string;
  receiverId: string;
}

export class SecretSantaDrawException extends Error {
  constructor(public readonly code: SecretSantaDrawError) {
    super(code);
    this.name = 'SecretSantaDrawException';
  }
}

function fail(code: SecretSantaDrawError): never {
  throw new SecretSantaDrawException(code);
}

export function validateConstraints(
  participants: readonly Participant[],
  constraints: readonly Constraint[],
): void {
  const participantIds = new Set(participants.map(({ id }) => id));
  const mustByGiver = new Map<string, string>();
  const mustByTarget = new Map<string, string>();
  const mustPairs = new Set<string>();
  const cannotPairs = new Set<string>();

  for (const constraint of constraints) {
    if (!participantIds.has(constraint.giverId) || !participantIds.has(constraint.targetId)) {
      fail('IMPOSSIBLE_DRAW');
    }
    if (constraint.giverId === constraint.targetId) {
      fail('SELF_CONSTRAINT');
    }

    const pairKey = `${constraint.giverId}:${constraint.targetId}`;

    if (constraint.type === 'must_draw') {
      if (mustPairs.has(`${constraint.targetId}:${constraint.giverId}`)) {
        fail('RECIPROCAL_MUST_DRAW');
      }
      if (mustByGiver.has(constraint.giverId)) {
        fail('MULTIPLE_MUST_DRAW_GIVER');
      }
      if (mustByTarget.has(constraint.targetId)) {
        fail('MULTIPLE_MUST_DRAW_TARGET');
      }
      mustByGiver.set(constraint.giverId, constraint.targetId);
      mustByTarget.set(constraint.targetId, constraint.giverId);
      mustPairs.add(pairKey);
    } else {
      if (mustPairs.has(pairKey)) {
        fail('CONFLICTING_CONSTRAINT');
      }
      cannotPairs.add(pairKey);
    }
  }

  for (const pairKey of cannotPairs) {
    const [giverId, targetId] = pairKey.split(':');
    if (mustPairs.has(`${targetId}:${giverId}`)) {
      fail('CONFLICTING_CONSTRAINT');
    }
  }
}

function shuffled<T>(values: readonly T[], rng: () => number): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.min(index, Math.max(0, Math.floor(rng() * (index + 1))));
    [result[index], result[randomIndex]] = [result[randomIndex]!, result[index]!];
  }
  return result;
}

export function drawSecretSanta(
  participants: readonly Participant[],
  constraints: readonly Constraint[],
  rng: () => number = Math.random,
): DrawPair[] {
  if (participants.length < MIN_PARTICIPANTS) {
    fail('INSUFFICIENT_PARTICIPANTS');
  }
  if (participants.length > MAX_PARTICIPANTS) {
    fail('MAX_PARTICIPANTS_EXCEEDED');
  }

  const normalizedNames = participants.map(({ name }) =>
    name.trim().toLocaleLowerCase(),
  );
  if (
    normalizedNames.some((name) => name.length === 0)
    || new Set(normalizedNames).size !== normalizedNames.length
  ) {
    fail('DUPLICATE_PARTICIPANT_NAME');
  }

  validateConstraints(participants, constraints);

  const participantIds = participants.map(({ id }) => id);
  const mustPairs = new Map(
    constraints
      .filter(({ type }) => type === 'must_draw')
      .map(({ giverId, targetId }) => [giverId, targetId]),
  );
  const cannotPairs = new Set(
    constraints
      .filter(({ type }) => type === 'cannot_draw')
      .map(({ giverId, targetId }) => `${giverId}:${targetId}`),
  );

  const assignment = new Map<string, string>();
  const usedTargets = new Set<string>();

  const candidatesFor = (giverId: string): string[] => {
    const forcedTarget = mustPairs.get(giverId);
    if (forcedTarget !== undefined) {
      return usedTargets.has(forcedTarget) ? [] : [forcedTarget];
    }

    return shuffled(
      participantIds.filter((targetId) =>
        targetId !== giverId
        && !usedTargets.has(targetId)
        && !cannotPairs.has(`${giverId}:${targetId}`),
      ),
      rng,
    );
  };

  const search = (): boolean => {
    if (assignment.size === participantIds.length) {
      return true;
    }

    const remainingGivers = participantIds.filter((giverId) => !assignment.has(giverId));
    let selectedGiver: string | undefined;
    let selectedCandidates: string[] | undefined;

    for (const giverId of remainingGivers) {
      const candidates = candidatesFor(giverId);
      if (candidates.length === 0) {
        return false;
      }
      if (selectedCandidates === undefined || candidates.length < selectedCandidates.length) {
        selectedGiver = giverId;
        selectedCandidates = candidates;
      }
    }

    if (selectedGiver === undefined || selectedCandidates === undefined) {
      return false;
    }

    for (const targetId of selectedCandidates) {
      assignment.set(selectedGiver, targetId);
      usedTargets.add(targetId);

      if (search()) {
        return true;
      }

      usedTargets.delete(targetId);
      assignment.delete(selectedGiver);
    }

    return false;
  };

  if (!search()) {
    fail('IMPOSSIBLE_DRAW');
  }

  return participantIds.map((giverId) => ({
    giverId,
    receiverId: assignment.get(giverId)!,
  }));
}
