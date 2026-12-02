import express, { type Request, type Response, type NextFunction } from "express";
import "dotenv/config";
import { goodCursor } from "./includes/good_cursor.ts";
import dotenv from "dotenv";
import { auth } from "./auth.ts";
import { hymns } from "./hymns.ts";

dotenv.config({ path: '../.env' });

goodCursor.init();

const app = express();
const port =3001;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));


app.listen(port, 'localhost', () => {
    console.log(`Server is running on http://localhost:${port}`);
    });


app.use((req: Request, res: Response, next: NextFunction) => {
    const started = Date.now();
    res.on("finish", () => {
      const ms = Date.now() - started;
      console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
    });
    next();
  });





app.get("/", (_req, res) => {
    res.send("Hello World");
});

app.use("/api/auth", auth);
app.use("/api/hymns", hymns);

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(error);
    if (res.headersSent) {
        return;
    }
    res.status(500).json({ success: false, error: "The hymn library could not be reached." });
});

export default app;