export class InvalidInputError extends Error {
  readonly code = 'INVALID_INPUT';

  constructor() {
    super('INVALID_INPUT');
    this.name = 'InvalidInputError';
  }
}

export function invalid(): never {
  throw new InvalidInputError();
}
