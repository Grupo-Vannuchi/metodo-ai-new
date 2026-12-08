/**
 * Purchase order statuses and the groups the readers use (Obras, etapa 3 §3). Pure, without "server-only": the
 * list and the detail, the indicators, the obra's Geral, the AI, the MCP and check:obras import it. A status added to
 * the enum goes here once and every reader follows (check:obras compares this list with the database enum).
 */
export const PURCHASE_STATUSES = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
  "PARTIAL",
  "RECEIVED",
  "CANCELED",
] as const;
export type PurchaseStatusKey = (typeof PURCHASE_STATUSES)[number];

/** Waiting for an approval: approving and returning act here. */
export const PURCHASE_PENDING_STATUSES: PurchaseStatusKey[] = ["PENDING_MANAGER", "PENDING_DIRECTOR"];
/** "Open": neither received in full nor canceled. */
export const PURCHASE_OPEN_STATUSES: PurchaseStatusKey[] = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
  "PARTIAL",
];
/** Receiving into stock: approved onward, until received in full. */
export const PURCHASE_RECEIVABLE_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL"];
/** Posting to Finance: approved onward, received included. */
export const PURCHASE_POSTABLE_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
/**
 * Canceling (etapa 4 §5): an open purchase that received nothing, a pending one too. PARTIAL is out: part of it
 * arrived, so it is closed with what arrived ("Encerrar com o recebido") instead of being canceled. Its own list on
 * purpose, apart from the open ones.
 */
export const PURCHASE_CANCELABLE_STATUSES: PurchaseStatusKey[] = [
  "DRAFT",
  "PENDING_MANAGER",
  "PENDING_DIRECTOR",
  "APPROVED",
  "ORDERED",
];
/**
 * Prices paid (etapa 3 §4): approved onward, received included. A draft, a pending or a canceled purchase never
 * counts: a price that was not approved is not a price paid. The same list as posting, kept apart on purpose (each
 * rule may change alone).
 */
export const PURCHASE_PRICED_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
/**
 * Committing the obra's money (etapa 4 §2): approved onward, received included, while not posted to Finance (once
 * posted, its expense counts instead). A draft, a pending or a canceled purchase never counts: it was not decided.
 * The same list as posting and prices, kept apart on purpose (each rule may change alone).
 */
export const PURCHASE_COMMITTED_STATUSES: PurchaseStatusKey[] = ["APPROVED", "ORDERED", "PARTIAL", "RECEIVED"];
