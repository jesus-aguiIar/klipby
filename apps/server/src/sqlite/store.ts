import { createHash } from "node:crypto";
import { checkHeader } from "@klipby/crypto";
import {
  type Attachment,
  type Batch,
  batch,
  envelope,
  identity,
  metadata,
  type Operation,
  type Result,
  type Rotation,
  record,
  result,
  time,
} from "@klipby/protocol";
import { z } from "zod";
import { decideOperation } from "../rules.ts";
import { type Access, Fault, type Reference, requireAccess, type Store } from "../store.ts";
import { AccessTables } from "./access.ts";

const maxBytes = 512 * 1024 * 1024;
const position = z.strictObject({
  space: z.uuid(),
  generation: z.uuid(),
  seq: time,
  after: z.string().max(36).nullable(),
});
export class SQLiteStore extends AccessTables implements Store {
  private readonly eventWindow: number;
  constructor(file: string, eventWindow = 4096) {
    super(file);
    this.eventWindow = eventWindow;
  }
  private seq() {
    return Number(this.db.prepare("SELECT seq FROM space").get()?.seq);
  }
  private event(clip: string) {
    const seq = Number(this.db.prepare("UPDATE space SET seq=seq+1 RETURNING seq").get()?.seq);
    this.db.prepare("INSERT INTO events VALUES(?,?)").run(seq, clip);
    this.db.prepare("UPDATE clips SET seq=? WHERE id=?").run(seq, clip);
    this.db.prepare("DELETE FROM events WHERE seq<=?").run(seq - this.eventWindow);
    return seq;
  }
  private retire(id: string, now: number) {
    this.db.prepare("DELETE FROM boxes WHERE clip=?").run(id);
    this.db
      .prepare("UPDATE clips SET meta=NULL,revision=revision+1,expires=NULL,accepted=? WHERE id=?")
      .run(now, id);
    return this.event(id);
  }
  protected override expire(now: number) {
    const rows = this.db.prepare("SELECT id FROM clips WHERE expires<=?").all(now);
    for (const row of rows) this.retire(String(row.id), now);
    return rows.length > 0;
  }
  clean(now: number) {
    const changed = this.atomic(() => {
      for (const table of ["sessions", "challenges", "grants", "rotations"])
        this.db.prepare(`DELETE FROM ${table} WHERE until<=?`).run(now);
      return this.expire(now);
    });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return changed;
  }
  rotate(a: Access, input: Rotation, now: number) {
    this.atomic(() => {
      this.authorize(a, now);
      const remove = this.db.prepare("DELETE FROM rotations WHERE source=? AND target=?");
      if (input.step === "abort") {
        remove.run(a.device, input.device);
        return;
      }
      if (input.step === "begin") {
        requireAccess(input.membership === this.membership(), "conflict", 409);
        requireAccess(
          !this.devices().some(
            (d) =>
              d.id === input.identity.id ||
              d.signId === input.identity.signId ||
              d.receiveId === input.identity.receiveId,
          ),
          "duplicate",
          409,
        );
        this.db.prepare("DELETE FROM rotations WHERE source=? OR until<=?").run(a.device, now);
        this.db
          .prepare("INSERT INTO rotations VALUES(?,?,?,?,?)")
          .run(
            a.device,
            input.identity.id,
            JSON.stringify(input.identity),
            input.membership,
            now + 1800000,
          );
        return;
      }
      const row = this.db
        .prepare("SELECT * FROM rotations WHERE source=? AND target=? AND until>?")
        .get(a.device, input.device, now);
      requireAccess(row && row.membership === this.membership(), "conflict", 409);
      const next = identity.parse(JSON.parse(String(row.identity)));
      if (input.step === "stage") {
        const owns = this.db.prepare(
          "SELECT 1 FROM boxes JOIN clips ON id=clip WHERE recipient=? AND id=? AND revision=? AND meta IS NOT NULL",
        );
        const stage = this.db.prepare("INSERT OR REPLACE INTO staged VALUES(?,?,?,?)");
        for (const { clipId, revision, box } of input.items) {
          requireAccess(owns.get(a.device, clipId, revision), "conflict", 409);
          try {
            checkHeader(box, next, "clip");
          } catch {
            throw new Fault("envelope");
          }
          stage.run(input.device, clipId, revision, JSON.stringify(box));
        }
        requireAccess(
          Number(this.db.prepare("SELECT coalesce(sum(length(body)),0) n FROM staged").get()?.n) <=
            maxBytes,
          "quota",
          409,
        );
        return;
      }
      this.expire(now);
      // Require an exact match in both directions. A concurrent edit, addition or
      // disappearance leaves the previous identity and every old box untouched.
      const counts = this.db
        .prepare(`SELECT
        (SELECT count(*) FROM clips WHERE meta IS NOT NULL) live,
        (SELECT count(*) FROM staged WHERE target=?) staged,
        (SELECT count(*) FROM clips c JOIN staged s ON s.clip=c.id AND s.revision=c.revision JOIN boxes b ON b.clip=c.id WHERE c.meta IS NOT NULL AND s.target=? AND b.recipient=?) matched`)
        .get(input.device, input.device, a.device);
      requireAccess(
        counts && counts.live === counts.matched && counts.staged === counts.live,
        "conflict",
        409,
      );
      const old = this.devices().find((d) => d.id === a.device);
      requireAccess(old && !old.revoked);
      this.db.prepare("UPDATE devices SET revoked=1,owner=0 WHERE id=?").run(a.device);
      this.add({ identity: next, name: old.name, until: now }, old.owner);
      this.db.prepare("DELETE FROM boxes WHERE recipient=?").run(a.device);
      this.db
        .prepare(
          "INSERT INTO boxes(clip,recipient,body,received) SELECT clip,target,body,1 FROM staged WHERE target=?",
        )
        .run(input.device);
      requireAccess(this.used() <= maxBytes, "quota", 409);
      this.db.prepare("DELETE FROM sessions WHERE device=?").run(a.device);
      this.db.prepare("DELETE FROM challenges WHERE json_extract(body,'$.device')=?").run(a.device);
      remove.run(a.device, input.device);
    });
  }
  private prior(a: Access, id: string, digest?: string) {
    const row = this.db.prepare("SELECT * FROM results WHERE id=?").get(id);
    if (!row) return;
    requireAccess(
      row.author === a.device && (!digest || !row.digest || digest === row.digest),
      "replay",
      409,
    );
    return result.parse(JSON.parse(String(row.result)));
  }
  private remember(a: Access, id: string, digest: string, value: Result) {
    this.db
      .prepare("INSERT INTO results VALUES(?,?,?,?)")
      .run(id, a.device, digest, JSON.stringify(value));
    return value;
  }
  cancel(a: Access, id: string, now: number) {
    return this.atomic(() => {
      this.authorize(a, now);
      return this.prior(a, id) ?? this.remember(a, id, "", { status: "cancelled", seq: this.seq() });
    });
  }
  commitOperation(a: Access, op: Operation, now: number) {
    const digest = createHash("sha256").update(JSON.stringify(op)).digest("hex");
    const m = op.meta;
    return this.atomic(() => {
      this.authorize(a, now);
      const prior = this.prior(a, m.operationId, digest);
      if (prior) return prior;
      requireAccess(m.space === this.space);
      this.expire(now);
      const old = this.db.prepare("SELECT * FROM clips WHERE id=?").get(m.clipId);
      let status: Result["status"] = decideOperation(
        op,
        a.device,
        this.devices(),
        this.membership(),
        old
          ? {
              revision: Number(old.revision),
              creator: old.meta ? metadata.parse(JSON.parse(String(old.meta))).creator : null,
            }
          : undefined,
        now,
      );
      if (status === "accepted") {
        if (op.kind === "delete") this.retire(m.clipId, now);
        else {
          const boxes = op.boxes.map((b) => JSON.stringify(b));
          const delta =
            boxes.reduce((n, s) => n + s.length, 0) -
            Number(
              this.db
                .prepare("SELECT coalesce(sum(length(CAST(body AS BLOB))),0) n FROM boxes WHERE clip=?")
                .get(m.clipId)?.n,
            );
          if (
            this.used() + delta > maxBytes ||
            (!old &&
              Number(this.db.prepare("SELECT count(*) n FROM clips WHERE meta IS NOT NULL").get()?.n) >=
                5000)
          )
            status = "quota";
          else {
            this.db
              .prepare(
                `INSERT INTO clips VALUES(?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,meta=excluded.meta,accepted=excluded.accepted,expires=excluded.expires`,
              )
              .run(m.clipId, m.revision, JSON.stringify(m), now, now, m.expiresAt);
            this.db.prepare("DELETE FROM boxes WHERE clip=?").run(m.clipId);
            op.boxes.forEach((b, i) => {
              this.db
                .prepare("INSERT INTO boxes(clip,recipient,body) VALUES(?,?,?)")
                .run(m.clipId, b.recipient, boxes[i]);
            });
            this.event(m.clipId);
          }
        }
      }
      return this.remember(a, m.operationId, digest, { status, seq: this.seq() });
    });
  }
  readSnapshot(a: Access, now: number) {
    return this.page(a, null, now);
  }
  readChanges(a: Access, cursor: string, now: number) {
    return this.page(a, cursor, now);
  }
  private page(a: Access, token: string | null, now: number): Batch {
    return this.atomic(() => {
      this.authorize(a, now);
      this.expire(now);
      const high = this.seq();
      let seq = high,
        after: string | null = "",
        reset = !token;
      if (token) {
        let p: z.infer<typeof position>;
        try {
          p = position.parse(JSON.parse(Buffer.from(token, "base64url").toString()));
        } catch {
          throw new Fault("cursor");
        }
        if (
          p.space !== this.space ||
          p.generation !== this.generation ||
          p.seq > high ||
          p.seq < high - this.eventWindow
        )
          reset = true;
        else {
          seq = p.seq;
          after = p.after;
        }
      }
      // A changed row moves past the snapshot watermark and is picked up by deltas.
      const snapshot = after !== null;
      const rows = snapshot
        ? this.db
            .prepare(
              `SELECT id,seq FROM clips WHERE id>? AND seq<=? AND meta IS NOT NULL ORDER BY id LIMIT 33`,
            )
            .all(after ?? "", seq)
        : this.db.prepare("SELECT clip id,seq FROM events WHERE seq>? ORDER BY seq LIMIT 33").all(seq);
      const ids = new Set(rows.slice(0, 32).map((r) => String(r.id)));
      const items = [],
        removed = [];
      for (const id of ids) {
        const r = this.db
          .prepare(
            `SELECT meta,body,created,accepted FROM clips JOIN boxes ON clip=id WHERE id=? AND recipient=?`,
          )
          .get(id, a.device);
        if (!r) {
          removed.push(id);
          continue;
        }
        items.push(
          record.parse({
            meta: metadata.parse(JSON.parse(String(r.meta))),
            box: envelope.parse(JSON.parse(String(r.body))),
            createdAt: r.created,
            acceptedAt: r.accepted,
          }),
        );
      }
      const more = rows.length > 32;
      if (!snapshot) seq = more ? Number(rows[31].seq) : high;
      after = snapshot && more ? String(rows[31].id) : null;
      const cursor = Buffer.from(
        JSON.stringify({ space: this.space, generation: this.generation, seq, after }),
      ).toString("base64url");
      return batch.parse({ items, removed, cursor, more: more || seq < high, reset });
    });
  }
  missing(a: Access, now: number) {
    return this.atomic(() => {
      this.authorize(a, now);
      this.expire(now);
      return this.db
        .prepare(`SELECT c.id, c.revision, d.id recipient FROM clips c JOIN boxes own ON own.clip=c.id AND own.recipient=?
 CROSS JOIN devices d WHERE d.revoked=0 AND NOT EXISTS(SELECT 1 FROM boxes b WHERE b.clip=c.id AND b.recipient=d.id) LIMIT 16`)
        .all(a.device)
        .map((r) => ({
          clipId: String(r.id),
          revision: Number(r.revision),
          recipient: String(r.recipient),
        }));
    });
  }
  attach(a: Access, { clipId, revision, box }: Attachment, now: number) {
    this.atomic(() => {
      this.authorize(a, now);
      this.expire(now);
      const to = this.devices().find((d) => !d.revoked && d.id === box.recipient);
      requireAccess(
        to &&
          this.db
            .prepare(
              "SELECT 1 FROM clips JOIN boxes ON clip=id WHERE id=? AND revision=? AND recipient=?",
            )
            .get(clipId, revision, a.device),
        "conflict",
        409,
      );
      try {
        checkHeader(box, to, "clip");
      } catch {
        throw new Fault("envelope");
      }
      const body = JSON.stringify(box);
      requireAccess(this.used() + body.length <= maxBytes, "quota", 409);
      if (
        this.db
          .prepare("INSERT OR IGNORE INTO boxes(clip,recipient,body) VALUES(?,?,?)")
          .run(clipId, to.id, body).changes
      )
        this.event(clipId);
    });
  }
  acknowledge(a: Access, refs: Reference[], now: number) {
    this.atomic(() => {
      this.authorize(a, now);
      for (const r of refs)
        this.db
          .prepare(
            `UPDATE boxes SET received=1 WHERE recipient=? AND clip=? AND EXISTS(SELECT 1 FROM clips WHERE id=? AND revision=? AND (expires IS NULL OR expires>?))`,
          )
          .run(a.device, r.clipId, r.clipId, r.revision, now);
    });
  }
  receipts(a: Access, r: Reference, now: number) {
    return this.atomic(() => {
      this.authorize(a, now);
      return this.db
        .prepare(
          "SELECT recipient FROM boxes JOIN clips ON id=clip WHERE clip=? AND revision=? AND received=1 AND (expires IS NULL OR expires>?)",
        )
        .all(r.clipId, r.revision, now)
        .map((r) => String(r.recipient));
    });
  }
}
