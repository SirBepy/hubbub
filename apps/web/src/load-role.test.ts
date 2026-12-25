import { describe, expect, it, vi } from "vitest";
import { loadRole } from "./load-role";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("loadRole", () => {
  it("resolves the chunk and reloads nothing when the fetch works", async () => {
    const reload = vi.fn();
    await expect(loadRole(() => Promise.resolve("mod"), memoryStorage(), reload)).resolves.toBe("mod");
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once when the chunk fetch fails, then gives up on a second failure", async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const fail = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));

    void loadRole(fail, storage, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));

    await expect(loadRole(fail, storage, reload)).rejects.toThrow("Failed to fetch");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("re-arms the reload after a later success", async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const fail = () => Promise.reject(new Error("gone"));

    void loadRole(fail, storage, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await loadRole(() => Promise.resolve("mod"), storage, reload);
    void loadRole(fail, storage, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });
});
