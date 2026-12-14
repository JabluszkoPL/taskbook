import type { ServerResponse } from "node:http";
import { MAX_BUFFERED_BYTES, MAX_STALLED_WRITES, SseHub } from "./sse";

function fakeResponse(writeResult: () => boolean, buffered = () => 0) {
  const handlers = new Map<string, () => void>();
  const res = {
    writeHead: vi.fn(),
    write: vi.fn(writeResult),
    on: (event: string, fn: () => void) => handlers.set(event, fn),
    get writableLength() {
      return buffered();
    },
    destroy: vi.fn(() => handlers.get("close")?.()),
    end: vi.fn(),
  };
  return res as unknown as ServerResponse & {
    destroy: ReturnType<typeof vi.fn>;
  };
}

describe("SseHub", () => {
  const hello = { type: "hello", version: "1", at: "x" } as const;

  it("drops a client whose writes keep returning false", () => {
    const hub = new SseHub(60_000);
    const stuck = fakeResponse(() => false);
    const fine = fakeResponse(() => true);
    hub.add(stuck, hello);
    hub.add(fine, hello);
    for (let i = 0; i < MAX_STALLED_WRITES; i++)
      hub.broadcast({ type: "open_task", taskId: "t" });
    expect(stuck.destroy).toHaveBeenCalled();
    expect(fine.destroy).not.toHaveBeenCalled();
    expect(hub.size).toBe(1);
    hub.close();
  });

  it("drops a client whose buffer grows too large", () => {
    const hub = new SseHub(60_000);
    const big = fakeResponse(
      () => true,
      () => MAX_BUFFERED_BYTES + 1,
    );
    hub.add(big, hello);
    expect(big.destroy).toHaveBeenCalled();
    expect(hub.size).toBe(0);
    hub.close();
  });

  it("closes the oldest stream past the cap", () => {
    const hub = new SseHub(60_000, 2);
    const [a, b, c] = [0, 1, 2].map(() => fakeResponse(() => true));
    hub.add(a, hello);
    hub.add(b, hello);
    hub.add(c, hello);
    expect(a.destroy).toHaveBeenCalled();
    expect(hub.size).toBe(2);
    hub.close();
  });
});
