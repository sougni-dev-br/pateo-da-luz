import express from "express";
import "express-async-errors";

import { reservationsRouter } from "../reservations.routes.js";

export function criarApp() {
  const app = express();
  app.use(express.json());
  app.use("/reservations", reservationsRouter);
  app.use((_e: unknown, _q: express.Request, res: express.Response, _n: express.NextFunction) => { res.status(500).json({ message: "erro" }); });
  return app;
}
