// Shared by all parse requests in this server process. Transfer a released slot
// directly to the oldest waiter so a new request cannot jump the queue.
const waiting: Array<() => void> = [];
let available = 2;

export async function withPdfWorker<T>(run: () => Promise<T>): Promise<T> {
  if (available > 0) {
    available--;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }

  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else available++;
  }
}
