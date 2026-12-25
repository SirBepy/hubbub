const RELOADED_KEY = "hubbub:role-chunk-reloaded";

/** Loads a role tree's chunk, reloading the page once if the fetch fails. The common failure is a
 * tab older than the latest deploy switching role and asking for a chunk hash that no longer
 * exists; a fresh document names the current ones. The flag lives in sessionStorage because it
 * must survive exactly that reload: a second failure means the network, not the deploy, so it
 * throws instead of reloading forever. */
export function loadRole<T>(
  load: () => Promise<T>,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  reload: () => void = () => location.reload(),
): Promise<T> {
  // A storage that throws must never turn a chunk that loaded into a failure, nor hide the real
  // load error; without the flag the safe default is "already reloaded", so no loop. Merely
  // reading `sessionStorage` throws where storage is blocked, so it is resolved inside the guard.
  const attempt = <R>(fn: () => R, fallback: R): R => {
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  const store = () => storage ?? sessionStorage;
  return load().then(
    (mod) => {
      attempt(() => store().removeItem(RELOADED_KEY), undefined);
      return mod;
    },
    (err) => {
      if (attempt(() => store().getItem(RELOADED_KEY), "1")) throw err;
      if (!attempt(() => (store().setItem(RELOADED_KEY, "1"), true), false)) throw err;
      reload();
      // Never settles: the page is going away, and rejecting would flash React's error path first.
      return new Promise<T>(() => {});
    },
  );
}
