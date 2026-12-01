import type { NextFunction, Request, Response } from "express";
import { denialMessage, denialStatusCode, resolveRequestSession } from "./account.ts";

export async function requireSession(req: Request, res: Response, next: NextFunction) {
  try {
    const check = await resolveRequestSession(req, "WEB");
    if (!check.ok) {
      const signedOut = check.reason === "none" || check.reason === "revoked";
      const status = signedOut ? 401 : denialStatusCode(check.reason);
      const error = signedOut ? "Sign in to change the library." : denialMessage(check.reason, "WEB");
      res.status(status).json({ success: false, error });
      return;
    }
    res.locals.session = check.session;
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: "Sign-in is not configured." });
  }
}
