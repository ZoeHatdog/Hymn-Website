import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";
import { resetLoginCodes } from "../api/includes/auth/codes.ts";
import { sessionHash } from "../api/includes/auth/session.ts";

class MailConfigError extends Error {
  constructor() {
    super("Gmail is not configured.");
    this.name = "MailConfigError";
  }
}

const sendLoginCode = jest.fn(async (_email: string, _code: string) => undefined);

jest.unstable_mockModule("../api/includes/auth/mail.ts", () => ({
  MailConfigError,
  sendLoginCode,
}));

type StoredUser = {
  id: string;
  type: unknown;
  firstname: unknown;
  lastname: unknown;
  enabled: unknown;
  email: string;
  hash: unknown;
};

type StoredHymn = Record<string, unknown> & { id: string };

const users = new Map<string, StoredUser>();
const hymns = new Map<string, StoredHymn>();

function putUser(extra: Partial<StoredUser> = {}) {
  const email = String(extra.email ?? "keeper@example.com").toLowerCase();
  const user: StoredUser = {
    id: "user-1",
    type: "WEB",
    firstname: "",
    lastname: "",
    enabled: 1,
    email,
    hash: "",
    ...extra,
    email,
  };
  users.set(email, user);
  return user;
}

jest.unstable_mockModule("../api/includes/good_cursor.ts", () => ({
  goodCursor: {
    getAll: async () => [...hymns.values()],
    getOne: async (_model: unknown, _params: unknown, criteria: Record<string, unknown>) => {
      if (typeof criteria.email === "string") {
        const user = users.get(criteria.email);
        return user ? [{ ...user }] : [];
      }
      const found = [...hymns.values()].find((row) =>
        Object.entries(criteria).every(([key, value]) => row[key] === value),
      );
      return found ? [found] : [];
    },
    insert: async (_model: unknown, values: Record<string, unknown>) => {
      const id = "created-id";
      hymns.set(id, { id, imagePaths: [], ...values });
      return [{ id }];
    },
    update: async (_model: unknown, values: Partial<StoredUser>, criteria: { email?: string }) => {
      const email = criteria?.email ?? "";
      const user = users.get(email);
      if (!user) return [];
      const next = { ...user, ...values };
      if ("hash" in values) next.hash = values.hash ?? "";
      users.set(email, next);
      return [{ id: user.id }];
    },
    delete: async () => ({ rows: [] }),
    buildNestedQuery: (sql: string) => ({ type: "sql", value: sql }),
  },
}));

const { auth } = await import("../api/auth.ts");
const { hymns: hymnRoutes } = await import("../api/hymns.ts");

function authApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", auth);
  return app;
}

function deskApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/hymns", hymnRoutes);
  return app;
}

const draft = {
  title: "Amazing Grace",
  author: "John Newton",
  lyrics: "Amazing grace, how sweet the sound",
  library: "TBC",
  page: 45,
  link: "https://example.test/grace",
  tags: ["grace"],
};

beforeEach(() => {
  resetLoginCodes();
  users.clear();
  hymns.clear();
  sendLoginCode.mockReset();
  sendLoginCode.mockImplementation(async () => undefined);
  delete process.env.AUTH_ALLOWED_EMAILS;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_REDIRECT_URI;
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function requestCode(app: express.Express, body: Record<string, unknown> = { email: "keeper@example.com" }) {
  return request(app).post("/api/auth/code").send(body);
}

async function verifyCode(
  app: express.Express,
  code: string,
  body: Record<string, unknown> = {},
) {
  return request(app)
    .post("/api/auth/code/verify")
    .send({ email: "keeper@example.com", code, ...body });
}

async function signIn(app: express.Express, body: Record<string, unknown> = {}) {
  const sent = await requestCode(app, { email: "keeper@example.com", ...body });
  const code = sendLoginCode.mock.calls.at(-1)?.[1] ?? "";
  const verified = await verifyCode(app, code, body);
  return { sent, verified, cookie: cookiePair(verified.headers["set-cookie"]) };
}

function cookiePair(cookies: string[] | undefined) {
  return (cookies ?? []).find((cookie) => cookie.startsWith("hymn_session="))?.split(";")[0] ?? "";
}

function configureGoogle() {
  process.env.GOOGLE_CLIENT_ID = "client-id";
  process.env.GOOGLE_CLIENT_SECRET = "client-secret";
  process.env.GOOGLE_REDIRECT_URI = "http://localhost:3001/api/auth/google/callback";
}

function mockGoogle(profile: Record<string, unknown>) {
  const original = globalThis.fetch;
  globalThis.fetch = jest.fn(async (url: string | URL) => {
    const target = String(url);
    if (target.includes("oauth2.googleapis.com")) {
      return new Response(JSON.stringify({ access_token: "token" }), { status: 200 });
    }
    return new Response(JSON.stringify(profile), { status: 200 });
  }) as typeof fetch;
  return original;
}

describe("account edges", () => {
  const app = authApp();
  const desk = deskApp();

  it("refuses a code when no account row exists", async () => {
    const response = await requestCode(app, { email: "missing@example.com" });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("That email is not on the desk.");
    expect(sendLoginCode).not.toHaveBeenCalled();
  });

  it.each([
    ["INACTIVE", "INACTIVE"],
    ["guest", "guest"],
    ["blank", ""],
    ["disabled number", "WEB"],
  ])("refuses a code for a %s account", async (_label, type) => {
    putUser({ type, enabled: type === "WEB" ? 0 : 1 });
    const response = await requestCode(app);

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("This account is locked.");
    expect(sendLoginCode).not.toHaveBeenCalled();
  });

  it.each([null, 2, "0", false])("treats enabled value %p as locked", async (enabled) => {
    putUser({ enabled });
    const response = await requestCode(app);

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("This account is locked.");
  });

  it("accepts an enabled flag stored as the string 1 and a lowercase role", async () => {
    putUser({ type: " web ", enabled: "1", firstname: "  Ada  ", lastname: " " });
    const { verified } = await signIn(app);

    expect(verified.status).toBe(200);
    expect(verified.body.data).toMatchObject({ email: "keeper@example.com", name: "Ada", type: "WEB" });
  });

  it.each(["mobile", "Mobile", "ADMIN", "", null])("treats client %p as the desk", async (client) => {
    putUser({ type: "MOBILE" });
    const response = await requestCode(app, { email: "keeper@example.com", client });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("This account is for the mobile app.");
  });

  it("keeps a desk account out of the mobile app", async () => {
    putUser({ type: "WEB" });
    const response = await requestCode(app, { email: "keeper@example.com", client: "MOBILE" });

    expect(response.status).toBe(403);
    expect(response.body.error).toBe("This account is for the desk.");
  });

  it("lets an admin sign in to either app", async () => {
    putUser({ type: "admin", firstname: "Ada", lastname: "Keeper" });
    const deskSignIn = await signIn(app);
    resetLoginCodes();
    const mobile = await signIn(app, { client: "MOBILE" });

    expect(deskSignIn.verified.body.data).toMatchObject({ name: "Ada Keeper", type: "ADMIN" });
    expect(mobile.verified.body.data.type).toBe("ADMIN");
  });

  it("uses the last name when the first name is blank", async () => {
    putUser({ firstname: "   ", lastname: " Lovelace " });
    const { verified } = await signIn(app);

    expect(verified.body.data.name).toBe("Lovelace");
  });

  it("falls back to the mailbox name when both names are blank", async () => {
    putUser({ firstname: null, lastname: null });
    const { verified } = await signIn(app);

    expect(verified.body.data.name).toBe("keeper");
  });

  it("stores the hash of the raw token and replaces it on the next sign-in", async () => {
    putUser();
    const first = await signIn(app);
    const firstHash = users.get("keeper@example.com")?.hash;
    const firstToken = decodeURIComponent(first.cookie.split("=")[1] ?? "");
    resetLoginCodes();
    const second = await signIn(app);
    const secondToken = decodeURIComponent(second.cookie.split("=")[1] ?? "");

    expect(firstHash).toBe(sessionHash(firstToken));
    expect(users.get("keeper@example.com")?.hash).toBe(sessionHash(secondToken));
    expect(firstHash).not.toBe(users.get("keeper@example.com")?.hash);

    const oldSession = await request(app).get("/api/auth/session").set("Cookie", first.cookie);
    const newSession = await request(app).get("/api/auth/session").set("Cookie", second.cookie);

    expect(oldSession.status).toBe(401);
    expect(newSession.status).toBe(200);
    expect(newSession.body.data.type).toBe("WEB");
  });

  it("does not clear the newer hash when an older cookie logs out", async () => {
    putUser();
    const first = await signIn(app);
    resetLoginCodes();
    const second = await signIn(app);
    const currentHash = users.get("keeper@example.com")?.hash;

    const logout = await request(app).post("/api/auth/logout").set("Cookie", first.cookie);
    const session = await request(app).get("/api/auth/session").set("Cookie", second.cookie);

    expect(logout.status).toBe(200);
    expect(users.get("keeper@example.com")?.hash).toBe(currentHash);
    expect(session.status).toBe(200);
  });

  it("leaves the stored hash alone when logout has no session", async () => {
    putUser({ hash: "kept" });
    const response = await request(app).post("/api/auth/logout");

    expect(response.status).toBe(200);
    expect(users.get("keeper@example.com")?.hash).toBe("kept");
  });

  it("locks the code after it was sent when the account is disabled before verify", async () => {
    putUser();
    const sent = await requestCode(app);
    const code = sendLoginCode.mock.calls.at(-1)?.[1] ?? "";
    putUser({ enabled: 0 });
    const verified = await verifyCode(app, code);

    expect(sent.status).toBe(200);
    expect(verified.status).toBe(403);
    expect(verified.body.error).toBe("This account is locked.");
    expect(verified.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses verify when the account row disappears", async () => {
    putUser();
    const sent = await requestCode(app);
    const code = sendLoginCode.mock.calls.at(-1)?.[1] ?? "";
    users.clear();
    const verified = await verifyCode(app, code);

    expect(sent.status).toBe(200);
    expect(verified.status).toBe(403);
    expect(verified.body.error).toBe("That email is not on the desk.");
  });

  it("rejects a desk session whose account was deleted", async () => {
    putUser();
    const { cookie } = await signIn(app);
    users.clear();

    const session = await request(app).get("/api/auth/session").set("Cookie", cookie);

    expect(session.status).toBe(403);
    expect(session.body.error).toBe("That email is not on the desk.");
  });

  it("rejects a mobile session that is presented to the desk", async () => {
    putUser({ type: "MOBILE" });
    const { cookie } = await signIn(app, { client: "MOBILE" });

    const session = await request(app).get("/api/auth/session").set("Cookie", cookie);
    const write = await request(desk).post("/api/hymns").set("Cookie", cookie).send(draft);

    expect(session.status).toBe(403);
    expect(session.body.error).toBe("This account is for the mobile app.");
    expect(write.status).toBe(403);
    expect(hymns.has("created-id")).toBe(false);
  });

  it.each([
    ["inactive", { type: "INACTIVE" }, "This account is locked."],
    ["disabled", { enabled: 0 }, "This account is locked."],
    ["unknown role", { type: "GUEST" }, "This account is locked."],
  ])("blocks a live %s session from changing the library", async (_label, patch, error) => {
    putUser();
    const { cookie } = await signIn(app);
    Object.assign(users.get("keeper@example.com") ?? {}, patch);

    const write = await request(desk).post("/api/hymns").set("Cookie", cookie).send(draft);

    expect(write.status).toBe(403);
    expect(write.body.error).toBe(error);
    expect(hymns.has("created-id")).toBe(false);
  });

  it("lets an admin change the library and refuses a replaced hash", async () => {
    putUser({ type: "ADMIN" });
    const { cookie } = await signIn(app);
    const saved = await request(desk).post("/api/hymns").set("Cookie", cookie).send(draft);
    const account = users.get("keeper@example.com");
    if (account) account.hash = "not-the-session";
    const again = await request(desk).post("/api/hymns").set("Cookie", cookie).send({ ...draft, page: 46 });

    expect(saved.status).toBe(201);
    expect(again.status).toBe(401);
    expect(again.body.error).toBe("Sign in to change the library.");
  });
});

describe("google account edges", () => {
  const app = authApp();

  async function callback() {
    return request(app)
      .get("/api/auth/google/callback")
      .query({ code: "auth-code", state: "state-token" })
      .set("Cookie", "hymn_oauth_state=state-token");
  }

  it.each([
    ["locked", { type: "INACTIVE" }, "/login?error=google_locked"],
    ["disabled", { enabled: 0 }, "/login?error=google_locked"],
    ["mobile only", { type: "MOBILE" }, "/login?error=google_mobile"],
    ["missing", null, "/login?error=google_not_allowed"],
  ])("sends a %s Google account back to login", async (_label, patch, location) => {
    configureGoogle();
    if (patch) putUser(patch);
    const original = mockGoogle({ email: "Keeper@Example.com", email_verified: true, name: "Keeper" });

    try {
      const response = await callback();
      expect(response.headers.location).toBe(location);
      expect(response.headers["set-cookie"]?.some((cookie) => cookie.startsWith("hymn_session="))).toBeFalsy();
    } finally {
      globalThis.fetch = original;
    }
  });

  it("signs an admin in from Google and stores the session hash", async () => {
    configureGoogle();
    putUser({ type: "ADMIN", firstname: "Ada", lastname: "Keeper" });
    const original = mockGoogle({ email: "keeper@example.com", email_verified: true, name: "Ignored" });

    try {
      const response = await callback();
      const cookie = cookiePair(response.headers["set-cookie"]);
      const token = decodeURIComponent(cookie.split("=")[1] ?? "");

      expect(response.headers.location).toBe("/");
      expect(users.get("keeper@example.com")?.hash).toBe(sessionHash(token));

      const session = await request(app).get("/api/auth/session").set("Cookie", cookie);
      expect(session.body.data).toMatchObject({ name: "Ada Keeper", type: "ADMIN" });
    } finally {
      globalThis.fetch = original;
    }
  });
});
