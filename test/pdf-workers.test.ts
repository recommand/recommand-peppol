import { expect, it } from "bun:test";
import { withPdfWorker } from "../utils/pipelines/parsing/pdf-workers";

it("admits two PDF jobs and hands slots to waiters in order, even after errors", async () => {
  const started: number[] = [];
  const gates = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
  const results = gates.map(({ promise }, i) => withPdfWorker(async () => {
    started.push(i);
    if (i === 2) throw new Error("spawn failed");
    await promise;
    return i;
  }));
  const complete = Promise.allSettled(results);
  expect(started).toEqual([0, 1]);
  gates[1].resolve();
  await results[1];
  await expect(results[2]).rejects.toThrow("spawn failed");
  expect(started).toEqual([0, 1, 2, 3]);
  gates[0].reject(new Error("worker failed"));
  await expect(results[0]).rejects.toThrow("worker failed");
  expect(started).toEqual([0, 1, 2, 3, 4]);
  gates[3].resolve();
  gates[4].resolve();
  expect((await complete).map((result) => result.status)).toEqual([
    "rejected", "fulfilled", "rejected", "fulfilled", "fulfilled",
  ]);
});
