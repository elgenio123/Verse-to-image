import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { config } from "./config.js";
import {
  getSettings,
  setSecret,
  getSecret,
  transaction,
  type DB,
} from "./db.js";
import { digest, constantEqual, verifyPassword } from "./crypto.js";
import {
  defaults,
  settingsSchema,
  appearanceSchema,
  passageSchema,
  summaryInputSchema,
} from "./model.js";
import { collection, lookup, corpusAvailable, frenchCorpusAvailable } from "./scripture.js";
import { localClock } from "./schedule.js";
import { Engine, type Job } from "./engine.js";
import { AppError, message } from "./errors.js";
import { testOpenrouter } from "./providers.js";
import { isTwoSentenceSummary } from "./summary.js";
import {dailyPalette,palettes,resolveAppearance} from "./palettes.js";
import {TelegramReceiver} from "./telegram.js";
export function createApp(
  cfg: ReturnType<typeof config>,
  db: DB,
  engine: Engine,
) {
  const app = express();
  const telegramReceiver = new TelegramReceiver(db,engine,cfg.key);
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "100kb" }));
  const asyncRoute =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res)).catch(next);
    };
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  function sessionToken(req: Request) {
    return (
      (req.headers.cookie || "")
        .split(";")
        .map((x) => x.trim())
        .find((x) => x.startsWith("dw_session="))
        ?.slice(11) || ""
    );
  }
  async function authenticated(req: Request) {
    const token = sessionToken(req);
    return (
      !!token &&
      !!(
        await db.query(
          "SELECT 1 FROM sessions WHERE token_hash=$1 AND expires_at>now()",
          [digest(token)],
        )
      ).rowCount
    );
  }
  const auth = asyncRoute(async (req, res) => {
    if (!(await authenticated(req)))
      throw new AppError("AUTH", "Sign in to continue.", 401);
    (res.locals.next as NextFunction)();
  });
  // A custom header plus exact Origin validation protects cookie-authenticated writes.
  app.use("/api", (req, res, next) => {
    if (
      req.method !== "GET" &&
      (req.headers["x-app-request"] !== "1" ||
        (req.headers.origin && req.headers.origin !== cfg.origin))
    )
      return res
        .status(403)
        .json({
          error: "This request must come from the application.",
          code: "CSRF",
        });
    next();
  });
  app.get(
    "/healthz",
    asyncRoute(async (_req, res) => {
      await db.query("SELECT 1");
      res.json({ ok: true });
    }),
  );
  app.post(
    "/api/login",
    asyncRoute(async (req, res) => {
      const password = z
        .object({ password: z.string().max(512) })
        .parse(req.body).password;
      const address = digest(req.ip || "unknown");
      const attempts = await db.query(
        "INSERT INTO login_attempts(address,attempts,reset_at) VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(address) DO UPDATE SET attempts=CASE WHEN login_attempts.reset_at<now() THEN 1 ELSE login_attempts.attempts+1 END,reset_at=CASE WHEN login_attempts.reset_at<now() THEN now()+interval '15 minutes' ELSE login_attempts.reset_at END RETURNING attempts",
        [address],
      );
      if (attempts.rows[0].attempts > 10)
        throw new AppError(
          "LOGIN_LIMIT",
          "Too many sign-in attempts. Try again in 15 minutes.",
          429,
        );
      if (!verifyPassword(password, cfg.passwordHash))
        throw new AppError(
          "AUTH",
          "The administrator password is incorrect.",
          401,
        );
      await db.query("DELETE FROM login_attempts WHERE address=$1", [address]);
      const token = randomBytes(32).toString("hex");
      await db.query(
        "INSERT INTO sessions(token_hash,expires_at) VALUES($1,now()+interval '7 days')",
        [digest(token)],
      );
      res.cookie("dw_session", token, {
        httpOnly: true,
        sameSite: "strict",
        secure: cfg.origin.startsWith("https:"),
        maxAge: 7 * 86400000,
        path: "/",
      });
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/session",
    asyncRoute(async (req, res) => {
      res.json({ authenticated: await authenticated(req) });
    }),
  );
  app.get(
    "/api/public/cards/:id",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (
        !card.published ||
        card.visibility !== "public" ||
        card.status !== "ready" ||
        card.kind === "preview"
      )
        throw new AppError("NOT_FOUND", "Public card not found.", 404);
      res.json({
        id: card.id,
        text: card.text,
        reference: card.reference,
        translation: card.translation,
        status: "ready",
        published: true,
        visibility: "public",
        kind: "manual",
        delivery_status: "none",
        image_bytes: card.image_bytes,
        created_at: card.created_at,
      });
    }),
  );
  app.get(
    "/media/:id.jpg",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (
        card.status !== "ready" ||
        (!(await authenticated(req)) &&
          !(
            card.published &&
            card.visibility === "public" &&
            card.kind !== "preview"
          ))
      )
        throw new AppError("NOT_FOUND", "Image not found.", 404);
      res
        .type("jpeg")
        .setHeader(
          "Content-Disposition",
          `${req.query.download ? "attachment" : "inline"}; filename="daily-word-${id}.jpg"`,
        );
      res.send(await readFile(engine.path(id)));
    }),
  );
  app.use("/api", (req, res, next) => {
    res.locals.next = next;
    auth(req, res, next);
  });
  app.post(
    "/api/logout",
    asyncRoute(async (req, res) => {
      await db.query("DELETE FROM sessions WHERE token_hash=$1", [
        digest(sessionToken(req)),
      ]);
      res.clearCookie("dw_session", { path: "/" });
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/settings",
    asyncRoute(async (_req, res) => {
      const names = (await db.query("SELECT name FROM secrets")).rows.map(
        (x) => x.name,
      );
      const settings = await getSettings(db);
      const paletteDate = localClock(new Date(), settings.schedule.timezone).date;
      res.json({
        settings,
        todayPalette: { ...dailyPalette(paletteDate), date: paletteDate },
        colorPalettes: palettes,
        defaults,
        credentials: {
          openrouter: names.includes("openrouter"),
          telegram: names.includes("telegram"),
        },
        telegramReceiver:(await db.query('SELECT last_polled_at,error FROM telegram_receiver WHERE id=true')).rows[0]||null,
        scripture: {
          fullBible: corpusAvailable,
          frenchBible: frenchCorpusAvailable,
          curatedCount: collection.length,
        },
        scheduler:
          (
            await db.query(
              "SELECT cursor_date::text,last_tick,error FROM scheduler WHERE id=true",
            )
          ).rows[0] || null,
      });
    }),
  );
  const sectionSchema = z.enum([
    "schedule",
    "scripture",
    "appearance",
    "openrouter",
    "telegram",
    "gallery",
  ]);
  app.put(
    "/api/settings/:section",
    asyncRoute(async (req, res) => {
      const section = sectionSchema.parse(req.params.section);
      const settings = await transaction(db, async (c) => {
        const s = (
          await c.query("SELECT value FROM settings WHERE id=true FOR UPDATE")
        ).rows[0].value;
        const updated = settingsSchema.parse({ ...s, [section]: req.body });
        await c.query("UPDATE settings SET value=$1 WHERE id=true", [
          JSON.stringify(updated),
        ]);
        if (section === "schedule")
          await c.query(
            "INSERT INTO scheduler(id,cursor_date) VALUES(true,$1) ON CONFLICT(id) DO UPDATE SET cursor_date=excluded.cursor_date,error=NULL",
            [localClock(new Date(), updated.schedule.timezone).date],
          );
        return updated;
      });
      res.json({ settings });
    }),
  );
  app.put(
    "/api/credentials/:provider",
    asyncRoute(async (req, res) => {
      const provider = z
        .enum(["openrouter", "telegram"])
        .parse(req.params.provider);
      const { value } = z
        .object({ value: z.string().max(512) })
        .parse(req.body);
      await setSecret(db, provider, value, cfg.key);
      res.json({ configured: !!value });
    }),
  );
  app.post(
    "/api/test-openrouter",
    asyncRoute(async (_req, res) => {
      const s = await getSettings(db);
      res.json({
        message: await testOpenrouter(
          await getSecret(db, "openrouter", cfg.key),
          s.openrouter,
        ),
      });
    }),
  );
  app.post(
    "/api/test-telegram",
    asyncRoute(async (_req, res) => {
      const settings = await getSettings(db);
      const card = await engine.insert(
        db,
        lookup("Psalm 23:1", {language:settings.scripture.source==='lsg1910'?'fr':'en'}),
        settings,
        "test",
      );
      res.status(202).json({ id: card.id });
    }),
  );
  app.get("/api/verses", (_req, res) =>
    res.json({
      verses: collection.map((v) => ({
        reference: v.reference,
        theme: v.theme,
      })),
    }),
  );
  app.get(
    "/api/lookup",
    asyncRoute(async (req, res) => {
      const s = await getSettings(db);
      res.json(lookup(z.string().max(180).parse(req.query.reference), {
        language: z.enum(['auto','en','fr']).parse(req.query.language || 'auto'),
        defaultLanguage: s.scripture.source === 'lsg1910' ? 'fr' : 'en',
      }));
    }),
  );
  const dateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((x) => {
      const d = new Date(x + "T12:00:00Z");
      return !isNaN(d.valueOf()) && d.toISOString().startsWith(x);
    }, "Enter a real calendar date");
  app.get(
    "/api/overrides",
    asyncRoute(async (_req, res) => {
      res.json({
        overrides: (
          await db.query(
            "SELECT local_date::text,passage FROM overrides ORDER BY local_date DESC LIMIT 100",
          )
        ).rows,
      });
    }),
  );
  app.put(
    "/api/overrides/:date",
    asyncRoute(async (req, res) => {
      const date = dateSchema.parse(req.params.date);
      const input = z
        .object({ reference: z.string().max(180), language:z.enum(['en','fr']).optional(), confirmed: z.literal(true) })
        .parse(req.body);
      const settings = await getSettings(db);
      const passage = lookup(input.reference, {language:input.language, defaultLanguage:settings.scripture.source==='lsg1910'?'fr':'en'});
      await transaction(db, async (c) => {
        const s = (await c.query("SELECT value FROM settings WHERE id=true"))
          .rows[0].value;
        if (date < localClock(new Date(), s.schedule.timezone).date)
          throw new AppError("DATE", "Choose today or a future date.");
        if (
          (
            await c.query("SELECT 1 FROM daily_cards WHERE local_date=$1", [
              date,
            ])
          ).rowCount
        )
          throw new AppError(
            "DATE_RESERVED",
            "A card is already reserved for this date. Use Create and explicitly make the finished card today’s card.",
            409,
          );
        await c.query(
          "INSERT INTO overrides(local_date,passage) VALUES($1,$2) ON CONFLICT(local_date) DO UPDATE SET passage=excluded.passage,confirmed_at=now()",
          [date, JSON.stringify(passage)],
        );
      });
      res.json({ ok: true, passage });
    }),
  );
  app.delete(
    "/api/overrides/:date",
    asyncRoute(async (req, res) => {
      await db.query("DELETE FROM overrides WHERE local_date=$1", [
        dateSchema.parse(req.params.date),
      ]);
      res.json({ ok: true });
    }),
  );
  app.get(
    "/api/today",
    asyncRoute(async (_req, res) => {
      const s = await getSettings(db);
      const date = localClock(new Date(), s.schedule.timezone).date;
      const result = await db.query(
        "SELECT c.* FROM daily_cards d JOIN cards c ON c.id=d.card_id WHERE d.local_date=$1",
        [date],
      );
      res.json({
        date,
        card: result.rows[0] ? publicFields(result.rows[0]) : null,
        schedule: s.schedule,
        scheduler:
          (
            await db.query(
              "SELECT last_tick,error FROM scheduler WHERE id=true",
            )
          ).rows[0] || null,
      });
    }),
  );
  function publicFields(card: Record<string, unknown>) {
    const {
      generation_config,
      request_key,
      source_text,
      art_direction,
      ...fields
    } = card;
    return card.kind === "summary"
      ? { ...fields, requires_resummary: card.status === "review" && !isTwoSentenceSummary(String(card.text), String(card.summary_language)) }
      : fields;
  }
  app.get(
    "/api/cards",
    asyncRoute(async (req, res) => {
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .max(100000)
        .parse(req.query.offset || 0);
      res.json({
        cards: (
          await db.query(
            "SELECT c.* FROM cards c WHERE kind IN ('daily','manual') OR EXISTS(SELECT 1 FROM telegram_requests t WHERE t.card_id=c.id AND t.kind='generate') ORDER BY created_at DESC LIMIT 24 OFFSET $1",
            [offset],
          )
        ).rows.map(publicFields),
      });
    }),
  );
  app.get(
    "/api/cards/:id",
    asyncRoute(async (req, res) => {
      res.json(
        publicFields(await engine.card(z.string().uuid().parse(req.params.id))),
      );
    }),
  );
  async function queueSpace() {
    if (
      (
        await db.query(
          "SELECT count(*) FROM cards WHERE status IN ('queued','claimed','generating','composing','rendering','summarizing')",
        )
      ).rows[0].count >= 50
    )
      throw new AppError(
        "QUEUE_FULL",
        "The generation queue is full. Wait for existing cards to finish.",
        429,
      );
  }
  app.post(
    "/api/summaries",
    asyncRoute(async (req, res) => {
      const input = summaryInputSchema.parse(req.body);
      await queueSpace();
      if (!(await getSecret(db, "openrouter", cfg.key)))
        throw new AppError(
          "OPENROUTER_AUTH",
          "Save your OpenRouter API key in Settings before summarizing.",
        );
      const card = await engine.insertSummary(input, await getSettings(db));
      res.status(202).json({ id: card.id });
    }),
  );
  app.get(
    "/api/summaries/:id",
    asyncRoute(async (req, res) => {
      const card = await engine.card(z.string().uuid().parse(req.params.id));
      if (card.kind !== "summary")
        throw new AppError("NOT_FOUND", "Summary draft not found.", 404);
      res.json({ card: publicFields(card), source: card.source_text || "" });
    }),
  );
  async function reviewedSummary(id: string) {
    const card = await engine.card(id);
    if (card.kind !== "summary" || card.status !== "review")
      throw new AppError(
        "SUMMARY_REVIEW",
        "Wait for the passage summary, then review it before creating the card.",
        409,
      );
    if (!isTwoSentenceSummary(card.text, card.summary_language || "en"))
      throw new AppError("SUMMARY_FORMAT", "This saved draft uses the previous summary format. Click Summarize again to create two short AI-written sentences before generating.", 409);
    return card;
  }
  app.post(
    "/api/cards",
    asyncRoute(async (req, res) => {
      const input = z
        .object({
          mode: z.enum(["lookup", "custom", "summary"]),
          passage: passageSchema,
          summaryId: z.string().uuid().optional(),
          requestKey: z.string().uuid(),
          appearance: appearanceSchema.optional(),
          confirmed: z.literal(true),
        })
        .parse(req.body);
      if (input.mode === "custom")
        throw new AppError(
          "SUMMARY_REQUIRED",
          "The wording option now summarizes passages. Refresh the app, choose Summarize a passage, and review its summary before generating.",
          409,
        );
      const summary =
        input.mode === "summary"
          ? await reviewedSummary(z.string().uuid().parse(input.summaryId))
          : null;
      const s = await getSettings(db);
      const passage = summary
        ? {
            text: summary.text,
            reference: summary.reference,
            translation: summary.translation,
          }
        : lookup(input.passage.reference, {language:input.passage.language || (input.passage.translation==='Louis Segond 1910'?'fr':'auto'),defaultLanguage:s.scripture.source==='lsg1910'?'fr':'en'});
      if (input.appearance) s.appearance = input.appearance;
      await queueSpace();
      const card = await engine.insert(
        db,
        passage,
        s,
        "manual",
        null,
        input.requestKey,
        null,
        summary?.art_direction,
      );
      res.status(202).json({ id: card.id });
    }),
  );
  app.post(
    "/api/preview",
    asyncRoute(async (req, res) => {
      const input = z
        .object({
          passage: passageSchema.optional(),
          appearance: appearanceSchema.optional(),
          summaryId: z.string().uuid().optional(),
        })
        .parse(req.body);
      const summary = input.summaryId
        ? await reviewedSummary(input.summaryId)
        : null;
      const s = await getSettings(db);
      if (input.appearance) s.appearance = input.appearance;
      const p = summary
        ? {
            text: summary.text,
            reference: summary.reference,
            translation: summary.translation,
          }
        : input.passage || lookup("Psalm 23:1", {language:s.scripture.source==='lsg1910'?'fr':'en'});
      const card = await engine.insert(
        db,
        p,
        s,
        "preview",
        null,
        null,
        null,
        summary?.art_direction,
      );
      res.status(202).json({ id: card.id });
    }),
  );
  app.post(
    "/api/cards/:id/retry",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (card.status !== "failed")
        throw new AppError(
          "STATUS",
          "Only a failed generation can be retried.",
          409,
        );
      const appearance = req.body.appearance
        ? appearanceSchema.parse(req.body.appearance)
        : card.appearance;
      const s = await getSettings(db);
      s.appearance = resolveAppearance(appearance, card.local_date || localClock(new Date(card.created_at),s.schedule.timezone).date);
      if (["preview", "test"].includes(card.kind))
        s.openrouter.fallback = "always";
      await db.query(
        "UPDATE cards SET status='queued',error=NULL,appearance=$2,generation_config=$3,updated_at=now() WHERE id=$1 AND status='failed'",
        [id, JSON.stringify(s.appearance), JSON.stringify(s)],
      );
      res.json({ id });
    }),
  );
  app.post(
    "/api/cards/:id/telegram",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (card.kind === "preview" || card.status !== "ready")
        throw new AppError(
          "STATUS",
          "Only finished cards can be sent. Settings previews stay private.",
        );
      if (
        card.delivery_status === "uncertain" &&
        req.body.confirmUncertain !== true
      )
        throw new AppError(
          "UNCERTAIN",
          "Check Telegram, then confirm a retry. The previous send may have succeeded.",
          409,
        );
      if (["sending", "queued"].includes(card.delivery_status))
        throw new AppError("STATUS", "Delivery is already queued.", 409);
      await db.query(
        "UPDATE cards SET delivery_status='queued',delivery_error=NULL WHERE id=$1",
        [id],
      );
      res.status(202).json({ id });
    }),
  );
  app.post(
    "/api/cards/:id/today",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (card.status !== "ready" || ["preview", "test"].includes(card.kind))
        throw new AppError("STATUS", "Choose a finished gallery card.");
      const s = await getSettings(db);
      const date = localClock(new Date(), s.schedule.timezone).date;
      await transaction(db, async (c) => {
        await c.query(
          "INSERT INTO daily_cards(local_date,card_id) VALUES($1,$2) ON CONFLICT(local_date) DO UPDATE SET card_id=excluded.card_id",
          [date, id],
        );
      });
      res.json({ ok: true, date });
    }),
  );
  app.post(
    "/api/cards/:id/visibility",
    asyncRoute(async (req, res) => {
      const id = z.string().uuid().parse(req.params.id);
      const card = await engine.card(id);
      if (card.kind === "preview" || card.status !== "ready")
        throw new AppError(
          "STATUS",
          "Only finished gallery cards can be published.",
        );
      const { visibility } = z
        .object({ visibility: z.enum(["private", "public"]) })
        .parse(req.body);
      await db.query(
        "UPDATE cards SET visibility=$2,published=$3 WHERE id=$1",
        [id, visibility, visibility === "public"],
      );
      res.json({ ok: true });
    }),
  );
  app.use("/internal", (req, res, next) => {
    if (
      !constantEqual(String(req.headers["x-internal-token"] || ""), cfg.token)
    )
      return res.status(401).json({ error: "Unauthorized" });
    next();
  });
  app.post(
    "/internal/telegram/poll",
    asyncRoute(async (_req,res)=>{res.json(await telegramReceiver.poll());}),
  );
  app.post(
    "/internal/next",
    asyncRoute(async (_req, res) => {
      await engine.prune();
      res.json(await engine.next());
    }),
  );
  app.post(
    "/internal/status",
    asyncRoute(async (_req, res) => {
      await db.query("SELECT 1");
      res.json({
        ok: true,
        scheduler:
          (
            await db.query(
              "SELECT last_tick,error FROM scheduler WHERE id=true",
            )
          ).rows[0] || null,
        queue: (
          await db.query("SELECT status,count(*) FROM cards GROUP BY status")
        ).rows,
        rssBytes: process.memoryUsage().rss,
      });
    }),
  );
  const jobSchema = z.object({
    id: z.string().uuid(),
    lease: z.string().uuid(),
    action: z.enum(["generate", "deliver", "summarize"]).default("generate"),
  });
  for (const [route, fn] of Object.entries({
    summarize: (j: Job) => engine.summarize(j),
    background: (j: Job) => engine.background(j),
    compose: (j: Job) => engine.render(j),
    deliver: (j: Job) => engine.deliver(j),
  }))
    app.post(
      `/internal/${route}`,
      asyncRoute(async (req, res) => {
        res.json(await fn(jobSchema.parse(req.body)));
      }),
    );
  app.use((_req, res) =>
    res.status(404).json({ error: "Not found", code: "NOT_FOUND" }),
  );
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError)
      return res
        .status(400)
        .json({
          error: err.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; "),
          code: "VALIDATION",
        });
    res
      .status(err instanceof AppError ? err.status : 500)
      .json({
        error: message(err),
        code: err instanceof AppError ? err.code : "INTERNAL",
      });
  });
  return app;
}
