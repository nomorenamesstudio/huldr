/**
 * Run an async job one at a time. Calls made while it runs are coalesced: only
 * the newest one runs next, so the result always matches the latest request.
 */
export function latestWins<T>(job: (arg: T) => Promise<void>): ((arg: T) => void) & { cancel(): void } {
  let running = false;
  let queued: { arg: T } | null = null;
  const pump = async (arg: T): Promise<void> => {
    running = true;
    try {
      await job(arg);
    } finally {
      running = false;
      const next = queued;
      queued = null;
      if (next) void pump(next.arg);
    }
  };
  const run = (arg: T): void => {
    if (running) queued = { arg };
    else void pump(arg);
  };
  return Object.assign(run, {
    cancel(): void {
      queued = null;
    },
  });
}
