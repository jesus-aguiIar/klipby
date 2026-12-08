import {
  type Challenge,
  challenge,
  device,
  directory,
  identity,
  type Join,
  request,
} from "@klipby/protocol";
import { z } from "zod";
import { type Access, Fault, type Grant, requireAccess } from "../store.ts";
import { connect } from "./schema.ts";

export abstract class AccessTables {
  protected db: ReturnType<typeof connect>;
  readonly space: string;
  protected generation: string;
  constructor(file: string) {
    this.db = connect(file);
    const row = this.db.prepare("SELECT * FROM space").get();
    this.space = z.uuid().parse(row?.id);
    this.generation = z.uuid().parse(row?.generation);
  }
  close() {
    if (this.db.isOpen) this.db.close();
  }
  protected atomic<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = work();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  protected devices(countMissing = false) {
    return this.db
      .prepare(
        `SELECT *, CASE WHEN ? AND revoked=0 THEN (SELECT count(*) FROM clips WHERE meta IS NOT NULL) - (SELECT count(*) FROM boxes WHERE recipient=d.id) ELSE 0 END missing FROM devices d`,
      )
      .all(Number(countMissing))
      .map((row) =>
        device.parse({
          ...identity.parse(JSON.parse(String(row.identity))),
          name: row.name,
          owner: row.owner === 1,
          revoked: row.revoked === 1,
          lastSeen: row.seen,
          missing: row.revoked ? 0 : row.missing,
        }),
      );
  }
  protected membership() {
    return Number(this.db.prepare("SELECT membership FROM space").get()?.membership);
  }
  protected changed() {
    this.db.exec("UPDATE space SET membership=membership+1");
  }
  needsSetup() {
    return this.membership() === 0;
  }
  status(now: number) {
    const rows = this.db.prepare("SELECT kind FROM grants WHERE until>?").all(now);
    return {
      v: 1 as const,
      space: this.space,
      setup: rows.some((r) => r.kind === "setup"),
      recover: rows.some((r) => r.kind === "recover"),
    };
  }
  grant(kind: Grant, hash: string, now: number, a?: Access) {
    return this.atomic(() => {
      if (kind === "invite") {
        requireAccess(a);
        this.authorize(a, now, true);
        this.db.prepare("DELETE FROM grants WHERE until<=?").run(now);
        requireAccess(
          Number(this.db.prepare("SELECT count(*) n FROM grants WHERE kind='invite'").get()?.n) < 10,
          "limit",
          429,
        );
      } else {
        requireAccess(
          (kind === "setup") === this.needsSetup(),
          "Elige setup para un espacio nuevo o recover para uno existente",
        );
        this.db.exec("DELETE FROM grants WHERE kind!='invite'");
      }
      const until = now + 300000;
      this.db.prepare("INSERT INTO grants(hash,kind,until) VALUES(?,?,?)").run(hash, kind, until);
      return until;
    });
  }
  enroll(kind: Grant, hash: string, join: Omit<Join, "until">, now: number) {
    this.atomic(() => {
      const row = this.db
        .prepare("SELECT * FROM grants WHERE hash=? AND kind=? AND until>? AND applicant IS NULL")
        .get(hash, kind, now);
      requireAccess(row, "invalidCode");
      const pending = request.parse({ ...join, until: row.until });
      if (kind === "invite") {
        this.db
          .prepare("UPDATE grants SET applicant=?,request=? WHERE hash=?")
          .run(join.identity.id, JSON.stringify(pending), hash);
      } else {
        requireAccess((kind === "setup") === this.needsSetup());
        if (kind === "recover") {
          if (this.devices().filter((d) => !d.revoked).length >= 10) {
            this.db.exec(
              "DELETE FROM boxes WHERE recipient IN (SELECT id FROM devices WHERE owner=1); UPDATE devices SET revoked=1 WHERE owner=1",
            );
          }
          this.db.exec(
            "UPDATE devices SET owner=0; DELETE FROM grants; DELETE FROM sessions; DELETE FROM challenges",
          );
        }
        this.add(pending, true);
        this.db.prepare("DELETE FROM grants WHERE hash=?").run(hash);
      }
    });
  }
  protected add(join: Join, owner: boolean) {
    const list = this.devices();
    requireAccess(list.filter((d) => !d.revoked).length < 10 && list.length < 4096, "capacity", 409);
    requireAccess(
      !list.some(
        (d) =>
          d.id === join.identity.id ||
          d.signId === join.identity.signId ||
          d.receiveId === join.identity.receiveId,
      ),
      "duplicate",
      409,
    );
    this.db
      .prepare("INSERT INTO devices(id,identity,name,owner) VALUES(?,?,?,?)")
      .run(join.identity.id, JSON.stringify(join.identity), join.name, Number(owner));
    this.changed();
  }
  decide(a: Access, id: string, approve: boolean, now: number) {
    this.atomic(() => {
      this.authorize(a, now, true);
      const row = this.db
        .prepare("DELETE FROM grants WHERE applicant=? AND until>? RETURNING request")
        .get(id, now);
      requireAccess(row, "invalidCode");
      if (approve) this.add(request.parse(JSON.parse(String(row.request))), false);
    });
  }
  issue(pre: string, c: Challenge, now: number) {
    this.atomic(() => {
      const row = this.db.prepare("SELECT revoked FROM devices WHERE id=?").get(c.device);
      if (!row) {
        const pending = this.db
          .prepare("SELECT 1 FROM grants WHERE applicant=? AND until>?")
          .get(c.device, now);
        throw new Fault(pending ? "pending" : "unlinked", 403);
      }
      requireAccess(!row.revoked, "revoked");
      this.db.prepare("INSERT INTO challenges VALUES(?,?,?)").run(pre, JSON.stringify(c), c.until);
    });
  }
  pending(pre: string, now: number) {
    const row = this.db
      .prepare(
        `SELECT body,identity FROM challenges JOIN devices ON devices.id=json_extract(body,'$.device') WHERE hash=? AND until>? AND revoked=0`,
      )
      .get(pre, now);
    requireAccess(row, "challenge");
    return {
      challenge: challenge.parse(JSON.parse(String(row.body))),
      user: identity.parse(JSON.parse(String(row.identity))),
    };
  }
  login(pre: string, c: Challenge, hash: string, now: number) {
    this.atomic(() => {
      const current = this.pending(pre, now);
      requireAccess(
        JSON.stringify(current.challenge) === JSON.stringify(challenge.parse(c)) &&
          c.space === this.space,
        "challenge",
      );
      this.db.prepare("DELETE FROM challenges WHERE hash=?").run(pre);
      this.db
        .prepare(
          "DELETE FROM sessions WHERE hash IN (SELECT hash FROM sessions WHERE device=? ORDER BY until DESC LIMIT -1 OFFSET 7)",
        )
        .run(c.device);
      this.db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash, c.device, now + 86400000);
    });
  }
  authenticate(session: string, now: number) {
    const row = this.db
      .prepare(
        "SELECT device,identity FROM sessions JOIN devices ON device=id WHERE hash=? AND until>? AND revoked=0",
      )
      .get(session, now);
    requireAccess(row, "session", 401);
    return {
      session,
      device: String(row.device),
      identity: identity.parse(JSON.parse(String(row.identity))),
    };
  }
  protected authorize(a: Access, now: number, admin = false) {
    requireAccess(this.authenticate(a.session, now).device === a.device);
    if (admin)
      requireAccess(this.db.prepare("SELECT owner FROM devices WHERE id=?").get(a.device)?.owner === 1);
  }
  logout(a: Access) {
    this.atomic(() => {
      this.db.prepare("DELETE FROM sessions WHERE device=?").run(a.device);
      this.db.prepare("DELETE FROM challenges WHERE json_extract(body,'$.device')=?").run(a.device);
    });
  }
  protected abstract expire(now: number): boolean;
  directory(a: Access, now: number) {
    return this.atomic(() => {
      this.authorize(a, now);
      this.expire(now);
      this.db.prepare("UPDATE devices SET seen=? WHERE id=?").run(now, a.device);
      const devices = this.devices(true);
      const requests = devices.some((d) => d.id === a.device && d.owner)
        ? this.db
            .prepare("SELECT request FROM grants WHERE until>? AND applicant IS NOT NULL")
            .all(now)
            .map((r) => JSON.parse(String(r.request)))
        : [];
      return directory.parse({
        selfId: a.device,
        space: this.space,
        now,
        membership: this.membership(),
        devices,
        requests,
        used: this.used(),
      });
    });
  }
  protected used() {
    return Number(
      this.db.prepare("SELECT coalesce(sum(length(CAST(body AS BLOB))),0) n FROM boxes").get()?.n,
    );
  }
  rename(a: Access, id: string, name: string, now: number) {
    this.atomic(() => {
      this.authorize(a, now, a.device !== id);
      requireAccess(
        this.db.prepare("UPDATE devices SET name=? WHERE id=? AND revoked=0").run(name, id).changes,
      );
    });
  }
  revoke(a: Access, id: string, now: number) {
    this.atomic(() => {
      this.authorize(a, now, a.device !== id);
      requireAccess(
        this.db.prepare("UPDATE devices SET revoked=1 WHERE id=? AND owner=0 AND revoked=0").run(id)
          .changes,
      );
      this.db.prepare("DELETE FROM sessions WHERE device=?").run(id);
      this.db.prepare("DELETE FROM challenges WHERE json_extract(body,'$.device')=?").run(id);
      this.db.prepare("DELETE FROM boxes WHERE recipient=?").run(id);
      this.changed();
    });
  }
}
