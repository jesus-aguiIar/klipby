import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
export function connect(file: string) {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; PRAGMA synchronous=FULL; PRAGMA max_page_count=262144;",
  );
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  if (version === 0) {
    db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE space(id TEXT PRIMARY KEY,generation TEXT NOT NULL, membership INTEGER NOT NULL,seq INTEGER NOT NULL) STRICT;
 CREATE TABLE devices(id TEXT PRIMARY KEY, identity TEXT NOT NULL, name TEXT NOT NULL, owner INTEGER NOT NULL, revoked INTEGER DEFAULT 0, seen INTEGER DEFAULT 0) STRICT;
 CREATE UNIQUE INDEX owner ON devices(owner) WHERE owner=1;
 CREATE UNIQUE INDEX signing ON devices(json_extract(identity,'$.signId'));
 CREATE UNIQUE INDEX receiving ON devices(json_extract(identity,'$.receiveId'));
 CREATE TABLE grants(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, until INTEGER NOT NULL, applicant TEXT UNIQUE, request TEXT) STRICT;
 CREATE TABLE challenges(hash TEXT PRIMARY KEY, body TEXT NOT NULL, until INTEGER NOT NULL) STRICT;
 CREATE TABLE sessions(hash TEXT PRIMARY KEY, device TEXT REFERENCES devices(id), until INTEGER NOT NULL) STRICT;
 CREATE TABLE clips(id TEXT PRIMARY KEY,revision INTEGER NOT NULL,meta TEXT,created INTEGER NOT NULL,accepted INTEGER NOT NULL,expires INTEGER,seq INTEGER NOT NULL) STRICT;
 CREATE INDEX expiration ON clips(expires);
 CREATE TABLE boxes(clip TEXT REFERENCES clips(id),recipient TEXT REFERENCES devices(id),body TEXT NOT NULL,received INTEGER DEFAULT 0,PRIMARY KEY(clip,recipient)) STRICT;
 CREATE INDEX recipient_boxes ON boxes(recipient);
 CREATE TABLE results(id TEXT PRIMARY KEY,author TEXT NOT NULL,digest TEXT NOT NULL,result TEXT NOT NULL) STRICT;
 CREATE TABLE events(seq INTEGER PRIMARY KEY,clip TEXT NOT NULL) STRICT;
 PRAGMA user_version=1;`);
    db.prepare("INSERT INTO space VALUES (?,?,0,0)").run(randomUUID(), randomUUID());
    db.exec("COMMIT");
  } else if (version !== 1) throw Error("Versión de base incompatible");
  // Staging is disposable. Only the final transaction touches durable identities and envelopes.
  db.exec(`CREATE TEMP TABLE rotations(source TEXT PRIMARY KEY,target TEXT UNIQUE,identity TEXT,membership INTEGER,until INTEGER) STRICT;
   CREATE TEMP TABLE staged(target TEXT REFERENCES rotations(target) ON DELETE CASCADE,clip TEXT,revision INTEGER,body TEXT,PRIMARY KEY(target,clip)) STRICT;`);
  return db;
}
