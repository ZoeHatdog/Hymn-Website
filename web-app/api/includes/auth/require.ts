import type { NextFunction, Request, Response } from "express";
import { denialMessage, denialStatusCode, resolveRequestSession } from "./account.ts";

export async function requireSession(req: Request, res: Response, next: NextFunction) {
  try {
    const check = await resolveRequestSession(req, "WEB");
    if (!check.ok) {
      if (check.reason === "none" || check.reason === "revoked") {
        res.status(401).json({ success: false, error: "Sign in to change the library." });
        return;
      }
      res.status(denialStatusCode(check.reason)).json({
        success: false,
        error: denialMessage(check.reason, "WEB"),
      });
      return;
    }
    res.locals.session = check.session;
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: "Sign-in is not configured." });
  }
}
