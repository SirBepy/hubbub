import { flushSync } from "react-dom";

/**
 * Runs `update` inside document.startViewTransition when the browser supports it, else applies
 * it immediately. flushSync forces the DOM mutation to finish synchronously inside the transition
 * callback - without it React's async commit can land after the browser has already snapshotted
 * the "old" frame, and the API captures no visual diff to animate.
 *
 * Reduced motion still goes through the transition: the root animation is an opacity-only
 * crossfade (styles.css), which is exactly the fade reduced motion asks for instead of a cut.
 */
export function transitionView(update: () => void): void {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    update();
  };
  try {
    const supported = typeof document !== "undefined" && typeof document.startViewTransition === "function";
    if (!supported) {
      run();
      return;
    }
    const transition = document.startViewTransition(() => flushSync(run));
    // Two phase changes inside one transition's lifetime (a mode change right behind a result,
    // say) make the browser skip the first, and its promises reject with "Transition was
    // skipped". The update itself still ran, so the rejection is expected noise, never an error.
    const ignore = () => {};
    transition.ready?.catch(ignore);
    transition.finished?.catch(ignore);
    transition.updateCallbackDone?.catch(ignore);
  } catch {
    // A page swap must never hang on a transition failure.
    run();
  }
}
