import type { Request } from "express";
import { goodCursor } from "../good_cursor.ts";
import { default_sort, fields, primary_key, schema, table } from "../models/user.js";
import {
  readCookie,
  readSession,
  safeEqual,
  sessionCookieName,
  sessionHash,
  signSession,
  type DeskSession,
} from "./session.ts";

const userModel = { fields, table, primary_key, default_sort, schema };

export const userRoles = ["WEB", "MOBILE", "INACTIVE", "ADMIN"] as const;

export type UserRole = (typeof userRoles)[number];
export type ClientSurface = "WEB" | "MOBILE";

export type DeskAccount = {
  id: string;
  type: UserRole;
  firstname: string;
  lastname: string;
  enabled: boolean;
  email: string;
  hash: string;
};

export type ResolvedSession = DeskSession & {
  id: string;
  type: UserRole;
};

type SessionDenial = "missing" | "locked" | "wrong_app" | "revoked";

export type SessionCheck =
  | { ok: true; session: ResolvedSession }
  | { ok: false; reason: "none" | SessionDenial };

const denialStatus: Record<SessionDenial, number> = {
  missing: 403,
  locked: 403,
  wrong_app: 403,
  revoked: 401,
};

export function clientSurface(value: unknown): ClientSurface {
  return value === "MOBILE" ? "MOBILE" : "WEB";
}

export function roleAllows(role: string, surface: ClientSurface): boolean {
  return role === "ADMIN" || role === surface;
}

export function denialStatusCode(reason: SessionDenial): number {
  return denialStatus[reason];
}

export function denialMessage(reason: SessionDenial, surface: ClientSurface): string {
  if (reason === "locked") return "This account is locked.";
  if (reason === "revoked") return "Sign in to open the desk.";
  if (reason === "wrong_app") {
    return surface === "WEB" ? "This account is for the mobile app." : "This account is for the desk.";
  }
  return "That email is not on the desk.";
}

export function googleDenial(reason: SessionDenial): string {
  if (reason === "locked") return "google_locked";
  if (reason === "wrong_app") return "google_mobile";
  return "google_not_allowed";
}

export async function accountDenial(email: string, surface: ClientSurface): Promise<SessionDenial | null> {
  const account = await findAccount(email);
  return accessDenial(account, surface);
}

export async function startSession(
  email: string,
  fallbackName: string,
  surface: ClientSurface,
): Promise<{ token: string; session: ResolvedSession } | { error: SessionDenial }> {
  const account = await findAccount(email);
  const denial = accessDenial(account, surface);
  if (denial || !account) return { error: denial ?? "missing" };

  const name = displayName(account, fallbackName);
  const token = signSession({ email: account.email, name });
  await goodCursor.update(
    userModel,
    { hash: sessionHash(token), updated: goodCursor.buildNestedQuery("CURRENT_TIMESTAMP") },
    { email: account.email },
  );

  return {
    token,
    session: {
      id: account.id,
      email: account.email,
      name,
      type: account.type,
      exp: readSession(token)?.exp ?? 0,
    },
  };
}

export async function resolveRequestSession(req: Request, surface: ClientSurface): Promise<SessionCheck> {
  const token = readCookie(req.headers.cookie, sessionCookieName);
  const signed = readSession(token);
  if (!token || !signed) return { ok: false, reason: "none" };

  const account = await findAccount(signed.email);
  const denial = accessDenial(account, surface);
  if (denial === "missing" || denial === "locked" || !account) {
    return { ok: false, reason: denial ?? "missing" };
  }
  if (!safeEqual(account.hash, sessionHash(token))) {
    return { ok: false, reason: "revoked" };
  }
  if (denial) return { ok: false, reason: denial };

  return {
    ok: true,
    session: {
      ...signed,
      id: account.id,
      email: account.email,
      name: displayName(account, signed.name),
      type: account.type,
    },
  };
}

export async function endStoredSession(req: Request): Promise<void> {
  const token = readCookie(req.headers.cookie, sessionCookieName);
  const signed = readSession(token);
  if (!token || !signed) return;

  const account = await findAccount(signed.email);
  if (!account || !safeEqual(account.hash, sessionHash(token))) return;

  await goodCursor.update(
    userModel,
    { hash: "", updated: goodCursor.buildNestedQuery("CURRENT_TIMESTAMP") },
    { email: account.email },
  );
}

async function findAccount(email: string): Promise<DeskAccount | null> {
  const rows = await goodCursor.getOne(userModel, undefined, { email });
  const row = rows[0];
  if (!row) return null;
  return mapAccount(row);
}

function accessDenial(account: DeskAccount | null, surface: ClientSurface): SessionDenial | null {
  if (!account) return "missing";
  if (!account.enabled || account.type === "INACTIVE") return "locked";
  if (!roleAllows(account.type, surface)) return "wrong_app";
  return null;
}

function mapAccount(row: Record<string, unknown>): DeskAccount {
  const type = String(row.type ?? "").trim().toUpperCase();
  return {
    id: String(row.id ?? ""),
    type: isUserRole(type) ? type : "INACTIVE",
    firstname: text(row.firstname),
    lastname: text(row.lastname),
    enabled: Number(row.enabled) === 1,
    email: text(row.email).toLowerCase(),
    hash: text(row.hash),
  };
}

function isUserRole(value: string): value is UserRole {
  return (userRoles as readonly string[]).includes(value);
}

function displayName(account: DeskAccount, fallback: string): string {
  const name = [account.firstname, account.lastname].filter((part) => part.length > 0).join(" ");
  return name || fallback;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
