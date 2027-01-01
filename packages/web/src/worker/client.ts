// Promise-based client for the engine worker. Cancel = terminate + respawn.
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onMessage?: (m: WorkerResponse) => void;
};

export class CancelledError extends Error {
  constructor() {
    super('cancelled');
  }
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
export type Request = DistributiveOmit<WorkerRequest, 'id'>;

class EngineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.type === 'done') {
        this.pending.delete(m.id);
        p.resolve(m.result);
      } else if (m.type === 'error') {
        this.pending.delete(m.id);
        p.reject(new Error(m.message));
      } else p.onMessage?.(m);
    };
    this.worker = w;
    return w;
  }

  call<T>(req: Request, onMessage?: (m: WorkerResponse) => void): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onMessage });
      this.ensure().postMessage({ ...req, id } as WorkerRequest);
    });
  }

  /** Stops whatever the worker is doing (the next call starts a fresh worker). */
  cancel() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new CancelledError());
    this.pending.clear();
  }
}

export const engine = new EngineClient();
