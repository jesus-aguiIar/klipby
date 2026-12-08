import type {
  Attachment,
  Batch,
  Challenge,
  Directory,
  Identity,
  Join,
  Operation,
  Result,
  Rotation,
} from "@klipby/protocol";
export type Reference = { clipId: string; revision: number };
export type Access = { device: string; session: string };
export type Grant = "setup" | "recover" | "invite";
export class Fault extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export function requireAccess(valid: unknown, message = "forbidden", status = 403): asserts valid {
  if (!valid) throw new Fault(message, status);
}
// Implementations authenticate inside the same transaction as the mutation.
// A cursor resumes an ordered, consistent page or explicitly requests a reset.
// Results, tombstones and sequence allocation survive restarts. Notify after return.
export type Awaitable<T> = T | Promise<T>;
export interface SyncStore {
  commitOperation(a: Access, op: Operation, now: number): Awaitable<Result>;
  cancel(a: Access, operationId: string, now: number): Awaitable<Result>;
  readSnapshot(a: Access, now: number): Awaitable<Batch>;
  readChanges(a: Access, cursor: string, now: number): Awaitable<Batch>;
  missing(a: Access, now: number): Awaitable<Array<Reference & { recipient: string }>>;
  attach(a: Access, input: Attachment, now: number): Awaitable<void>;
  acknowledge(a: Access, refs: Reference[], now: number): Awaitable<void>;
  receipts(a: Access, ref: Reference, now: number): Awaitable<string[]>;
}
export interface Store extends SyncStore {
  space: string;
  status(now: number): Awaitable<{ v: 1; space: string; setup: boolean; recover: boolean }>;
  grant(kind: Grant, hash: string, now: number, access?: Access): Awaitable<number>;
  enroll(kind: Grant, hash: string, join: Omit<Join, "until">, now: number): Awaitable<void>;
  decide(a: Access, id: string, approve: boolean, now: number): Awaitable<void>;
  issue(pre: string, challenge: Challenge, now: number): Awaitable<void>;
  pending(pre: string, now: number): Awaitable<{ challenge: Challenge; user: Identity }>;
  login(pre: string, challenge: Challenge, hash: string, now: number): Awaitable<void>;
  authenticate(hash: string, now: number): Awaitable<Access & { identity: Identity }>;
  logout(a: Access): Awaitable<void>;
  directory(a: Access, now: number): Awaitable<Directory>;
  rename(a: Access, id: string, name: string, now: number): Awaitable<void>;
  revoke(a: Access, id: string, now: number): Awaitable<void>;
  rotate(a: Access, input: Rotation, now: number): Awaitable<void>;
  clean(now: number): Awaitable<boolean>;
  close(): Awaitable<void>;
}
