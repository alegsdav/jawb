export type SaveState = "saved" | "saving" | "unsaved" | "error";

export const RETRY_DELAYS = [3000, 10000, 30000];

export type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type SaveQueue<T> = {
  push: (v: T, delay?: number) => void;
  saveNow: (v: T) => void;
  seed: (v: T) => void;
  flush: () => void;
  busy: () => boolean;
  hasPending: () => boolean;
  idle: () => Promise<void>;
  dispose: () => void;
};

export function createSaveQueue<T>(opts: {
  save: (v: T) => Promise<unknown>;
  onStatus?: (s: SaveState) => void;
  delay?: number;
  retryDelays?: number[];
  timers?: Timers;
  onError?: (e: unknown) => void;
}): SaveQueue<T> {
  const timers = opts.timers ?? realTimers;
  const delays = opts.retryDelays?.length ? opts.retryDelays : RETRY_DELAYS;
  const status = (s: SaveState) => opts.onStatus?.(s);
  let pending: { v: T } | null = null;
  let last: { v: T } | null = null;
  let inFlight = 0;
  let chain: Promise<unknown> = Promise.resolve();
  let timer: unknown = null;
  let retryTimer: unknown = null;
  let failures = 0;

  const clearTimers = () => {
    if (timer !== null) timers.clear(timer);
    if (retryTimer !== null) timers.clear(retryTimer);
    timer = retryTimer = null;
  };

  const flush = () => {
    clearTimers();
    const p = pending;
    if (!p) return;
    pending = null;
    inFlight++;
    status(failures ? "error" : "saving");
    chain = chain
      .catch(() => {})
      .then(() => opts.save(p.v))
      .then(
        () => {
          inFlight--;
          failures = 0;
          if (!pending && !inFlight) status("saved");
        },
        (e) => {
          inFlight--;
          opts.onError?.(e);
          if (!pending && (!last || last.v === p.v)) pending = p;
          status("error");
          if (retryTimer === null && timer === null) {
            const wait = delays[Math.min(failures, delays.length - 1)];
            failures++;
            retryTimer = timers.set(() => {
              retryTimer = null;
              flush();
            }, wait);
          }
        },
      );
  };

  return {
    push(v, delay = opts.delay ?? 800) {
      if (last && last.v === v) return;
      last = { v };
      pending = { v };
      if (!failures) status("unsaved");
      if (timer !== null) timers.clear(timer);
      timer = timers.set(() => {
        timer = null;
        flush();
      }, delay);
    },
    saveNow(v) {
      if (pending || !last || last.v !== v) pending = { v };
      last = { v };
      flush();
    },
    seed(v) {
      last = { v };
    },
    flush,
    busy: () => !!pending || inFlight > 0,
    hasPending: () => !!pending,
    idle: () => chain.then(
      () => {},
      () => {},
    ),
    dispose: clearTimers,
  };
}
