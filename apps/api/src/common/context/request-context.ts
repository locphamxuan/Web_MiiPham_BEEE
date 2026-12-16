import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

export interface Actor {
  type: 'STAFF' | 'CUSTOMER' | 'SYSTEM';
  id?: string;
}

export interface RequestContextData {
  requestId?: string;
  ip?: string;
  userAgent?: string;
  actor?: Actor;
}

const storage = new AsyncLocalStorage<RequestContextData>();

export const RequestContext = {
  get: (): RequestContextData => storage.getStore() ?? {},
  setActor(actor: Actor) {
    const store = storage.getStore();
    if (store) store.actor = actor;
  },
  run<T>(data: RequestContextData, fn: () => T): T {
    return storage.run(data, fn);
  },
};

export function requestContextMiddleware(req: Request & { id?: string }, _res: Response, next: NextFunction) {
  storage.run(
    { requestId: req.id ? String(req.id) : undefined, ip: req.ip, userAgent: req.headers['user-agent'] },
    () => next(),
  );
}
