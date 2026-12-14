import { Prisma } from "@prisma/client";

/** Violação de índice único (P2002) — reenvio do webhook ou corrida de criação. */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Violação de chave estrangeira (P2003): uma linha ainda aponta para a que se quis apagar (`onDelete: Restrict`). */
export function isForeignKeyViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003";
}
