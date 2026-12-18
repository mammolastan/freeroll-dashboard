/**
 * A change the rules refuse. The message can be shown to the person as it is;
 * `status` is what an admin API route answers with.
 */
export class ServiceError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

/** A unique index refused the row, from any Prisma client (the tests use their own). */
export function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (error as { code?: string }).code === 'P2002' || error.message.includes('Unique constraint failed');
}
