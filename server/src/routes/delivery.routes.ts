import { Router } from 'express';
import type { Database } from '../db/pool.js';
import { deleteDay, putDay, putRoutine, readRoutine } from '../controllers/delivery.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

/** The delivery routine: everybody may read it, only an administrator sets it. */
export function createDeliveryRouter(deps: { db: Database; jwtSecret: string }): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, jwtSecret: deps.jwtSecret });
  const admin = requireRole('ADMIN');
  router.get('/routine', auth, readRoutine(deps.db));
  router.put('/routine', auth, admin, putRoutine(deps.db));
  router.put('/days/:date', auth, admin, putDay(deps.db));
  router.delete('/days/:date', auth, admin, deleteDay(deps.db));
  return router;
}
