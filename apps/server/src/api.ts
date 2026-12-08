import { createHash, randomBytes } from "node:crypto";
import { validateIdentity, verifyChallenge, verifyRequest } from "@klipby/crypto";
import * as p from "@klipby/protocol";
import express, { type Request, type Response } from "express";
import { ZodError } from "zod";
import { Fault, requireAccess, type Store } from "./store.ts";

export const secret = () => randomBytes(32).toString("base64url");
export const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
export const developmentOrigin = "http://127.0.0.1:43173";
function token(req: Request, name: string) {
  const value = req.headers.cookie
    ?.split(/; */)
    .find((x) => x.startsWith(`${name}=`))
    ?.slice(name.length + 1);
  return hash(value ?? "");
}

export function api(store: Store, origin: string, dist: string) {
  const localDev = origin === developmentOrigin;
  const cookie = {
    secure: !localDev,
    httpOnly: true,
    sameSite: "strict",
    path: localDev ? "/api/v1" : "/",
  } as const;
  const session = localDev ? "klipby-dev-session" : "__Host-klipby";
  const pre = localDev ? "klipby-dev-pre" : "__Host-klipby-pre";
  const app = express();
  app.disable("x-powered-by");
  const streams = new Map<Response, string>();
  const proofs = new Map<string, { session: string; until: number }>();
  const counts = new Map<string, number>();
  let minute = 0,
    uploads = 0;
  function allow(req: Request, group: string, limit: number) {
    const current = Math.floor(Date.now() / 60000);
    if (minute !== current) {
      minute = current;
      counts.clear();
    }
    const key = group + req.socket.remoteAddress;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    requireAccess(n <= limit, "rate", 429);
  }
  async function notify() {
    for (const [res, key] of streams) {
      try {
        await store.authenticate(key, Date.now());
        res.write("data: change\n\n");
      } catch {
        res.end();
        streams.delete(res);
      }
    }
  }
  const timer = setInterval(async () => {
    const now = Date.now();
    for (const [nonce, item] of proofs) if (item.until <= now) proofs.delete(nonce);
    try {
      if (await store.clean(Date.now())) await notify();
    } catch {
      console.error("No se pudo completar la limpieza. Comprueba el disco y el acceso a SQLite.");
    }
    for (const [res, key] of streams) {
      try {
        await store.authenticate(key, Date.now());
        res.write(": keepalive\n\n");
      } catch {
        res.end();
        streams.delete(res);
      }
    }
  }, 20000);
  timer.unref();
  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'self'; worker-src 'self'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Opener-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      "Permissions-Policy":
        "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), clipboard-read=(self), clipboard-write=(self)",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
    });
    requireAccess(
      req.headers.host === new URL(origin).host &&
        (!req.headers.origin || req.headers.origin === origin),
      "origin",
    );
    allow(req, "all", 1800);
    next();
  });
  app.post(
    "/api/v1/:action",
    async (req, _res, next) => {
      requireAccess(
        req.headers.origin === origin && req.get("X-Klipby") === "1" && req.is("application/json"),
        "origin",
      );
      const action = req.params.action;
      if (!["status", "setup", "recover", "join", "challenge", "login"].includes(action))
        await store.authenticate(token(req, session), Date.now());
      if (action === "commit" || action === "rotate" || action === "attach") {
        requireAccess(uploads < 4, "rate", 429);
        uploads++;
        _res.once("close", () => {
          uploads--;
        });
      }
      if (["join", "setup", "recover"].includes(action)) allow(req, "enroll", 12);
      if (["challenge", "login"].includes(action)) allow(req, "login", 100);
      express.json({
        limit:
          action === "commit" || action === "rotate" ? "7mb" : action === "attach" ? "720kb" : "12kb",
        inflate: false,
        verify(_request, _response, bytes) {
          _res.locals.digest = createHash("sha256").update(bytes).digest("base64url");
        },
      })(req, _res, next);
    },
    async (req, res) => {
      let now = Date.now();
      const action = req.params.action;
      const body: unknown = req.body;
      const ok = () => res.json({ ok: true });
      switch (action) {
        case "status":
          return res.json(await store.status(now));
        case "setup":
        case "recover":
        case "join": {
          const { identity, name, secret } = p.enrollment.parse(body);
          try {
            await validateIdentity(identity);
          } catch {
            throw new Fault("identity");
          }
          await store.enroll(
            action === "join" ? "invite" : action,
            hash(secret),
            { identity, name },
            Date.now(),
          );
          await notify();
          return ok();
        }
        case "challenge": {
          const { device } = p.challengeRequest.parse(body);
          const nonce = secret(),
            context = secret();
          const challenge = p.challenge.parse({
            device,
            space: store.space,
            purpose: "device.authenticate",
            v: 1,
            audience: origin,
            nonce,
            until: now + 60000,
          });
          await store.issue(hash(context), challenge, now);
          res.cookie(pre, context, { ...cookie, maxAge: 60000 });
          return res.json(challenge);
        }
        case "login": {
          const { signature } = p.challengeResponse.parse(body);
          const context = token(req, pre);
          const { challenge, user } = await store.pending(context, now);
          try {
            await verifyChallenge(signature, user, challenge);
          } catch {
            throw new Fault("challenge", 403);
          }
          const key = secret();
          await store.login(context, challenge, hash(key), Date.now());
          res.clearCookie(pre, cookie);
          res.cookie(session, key, { ...cookie, maxAge: 86400000 });
          return ok();
        }
      }
      const key = token(req, session);
      const a = await store.authenticate(key, now);
      if (action === "proof") {
        requireAccess(proofs.size < 4096, "rate", 429);
        const nonce = secret();
        proofs.set(nonce, { session: key, until: now + 60000 });
        return res.json({ v: 1, nonce });
      }
      const nonce = req.get("X-Klipby-Nonce") ?? "";
      const ticket = proofs.get(nonce);
      const signature = req.get("X-Klipby-Proof");
      requireAccess(
        ticket && ticket.session === key && ticket.until > now && signature && signature.length <= 2400,
        "proof",
      );
      // Consume before any await so concurrent copies cannot both succeed.
      proofs.delete(nonce);
      try {
        await verifyRequest(signature, a.identity, {
          v: 1,
          purpose: "device.request",
          space: store.space,
          device: a.device,
          audience: origin,
          nonce,
          method: "POST",
          action,
          digest: res.locals.digest,
        });
      } catch {
        throw new Fault("proof", 403);
      }
      now = Date.now();
      requireAccess(ticket.until > now, "proof");
      await store.authenticate(key, now);
      switch (action) {
        case "events": {
          requireAccess(
            streams.size < 64 && [...streams.values()].filter((s) => s === key).length < 8,
            "limit",
            429,
          );
          res.set({
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            Connection: "keep-alive",
          });
          res.flushHeaders();
          streams.set(res, key);
          res.on("close", () => streams.delete(res));
          res.write("data: ready\n\n");

          return;
        }
        case "rotate": {
          const input = p.rotation.parse(body);
          if (input.step === "begin") {
            try {
              await validateIdentity(input.identity);
              await verifyRequest(input.signature, input.identity, {
                v: 1,
                purpose: "device.request",
                device: input.identity.id,
                space: store.space,
                audience: origin,
                nonce: a.identity.signId,
                method: "POST",
                action: "rotate",
                digest: hash(a.device),
              });
            } catch {
              throw new Fault("identity", 403);
            }
          }
          await store.rotate(a, input, Date.now());
          if (input.step === "finish") await notify();
          return ok();
        }
        case "directory":
          return res.json(await store.directory(a, now));
        case "logout":
          await store.logout(a);
          res.clearCookie(session, cookie);
          break;
        case "invite": {
          const code = secret();
          return res.json({ secret: code, until: await store.grant("invite", hash(code), now, a) });
        }
        case "decide": {
          const d = p.decision.parse(body);
          await store.decide(a, d.device, d.approve, now);
          break;
        }
        case "rename": {
          const d = p.rename.parse(body);
          await store.rename(a, d.device, d.name, now);
          break;
        }
        case "revoke":
          await store.revoke(a, p.challengeRequest.parse(body).device, now);
          break;
        case "read": {
          const { cursor } = p.readRequest.parse(body);
          return res.json(
            cursor ? await store.readChanges(a, cursor, now) : await store.readSnapshot(a, now),
          );
        }
        case "commit": {
          const result = await store.commitOperation(a, p.operation.parse(body), Date.now());
          if (result.status === "accepted") await notify();
          return res.json(result);
        }
        case "cancel":
          return res.json(await store.cancel(a, p.cancellation.parse(body).operationId, now));
        case "missing":
          return res.json(await store.missing(a, now));
        case "attach":
          await store.attach(a, p.attachment.parse(body), now);
          break;
        case "ack":
          await store.acknowledge(a, p.ack.parse(body), now);
          return ok();
        case "receipts":
          return res.json(await store.receipts(a, p.reference.parse(body), now));
        default:
          throw new Fault("route", 404);
      }
      await notify();
      return ok();
    },
  );
  app.use(express.static(dist, { dotfiles: "deny", index: "index.html", redirect: false }));
  app.use((_req, res) => {
    res.sendStatus(404);
  });
  app.use(
    (err: Error & { status?: number }, _req: Request, res: Response, _next: express.NextFunction) => {
      const status = err instanceof ZodError ? 400 : (err.status ?? 500);
      res.status(status).json({
        error:
          err instanceof Fault
            ? err.message
            : status === 413
              ? "size"
              : status >= 500
                ? "server"
                : "invalid",
      });
    },
  );
  return {
    app,
    shutdown() {
      clearInterval(timer);
      for (const res of streams.keys()) res.end();
      streams.clear();
      proofs.clear();
    },
  };
}
