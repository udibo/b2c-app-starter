import { useCallback, useEffect, useState } from "react";

/**
 * Returns `afterCommit(effect)`, which runs `effect` once React has committed
 * every state update made before the call. Use it to move focus to something
 * those updates render: a `requestAnimationFrame` can fire before React commits
 * them, and then finds nothing to focus.
 */
export function useAfterCommit(): (effect: () => void) => void {
  const [pending, setPending] = useState<{ effect: () => void } | null>(null);
  useEffect(() => {
    pending?.effect();
  }, [pending]);
  return useCallback((effect: () => void) => setPending({ effect }), []);
}
