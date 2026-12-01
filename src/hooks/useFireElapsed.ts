import { useEffect, useRef, useState } from "react";

import { useLaunchMachineSelector } from "@/components/launchMachineProvider";

const TICK_MS = 100;

/**
 * Milliseconds since the UI saw the firing station enter FIRE, or null when
 * not in FIRE or when the start time is unknown.
 *
 * The clock starts when the UI first sees FIRE in a polled state record, so it
 * runs slightly behind the board (up to one poll). If the page loads while the
 * station is already in FIRE, we never saw the transition and can't know how
 * far in it is, so this stays null rather than showing a wrong countdown.
 */
export function useFireElapsed(): number | null {
  const fsState = useLaunchMachineSelector(
    (state) => state.context.deviceStates.fsState?.data.state,
  );

  // undefined = no state seen yet; used to tell "loaded mid-FIRE" apart from
  // "watched it enter FIRE".
  const prevStateRef = useRef<string | undefined>(undefined);
  const [fireStart, setFireStart] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (fsState === undefined) return;
    const prev = prevStateRef.current;
    prevStateRef.current = fsState;
    if (fsState !== "FIRE") {
      setFireStart(null);
    } else if (prev !== undefined && prev !== "FIRE") {
      const t = Date.now();
      setFireStart(t);
      setNow(t);
    }
  }, [fsState]);

  useEffect(() => {
    if (fireStart === null) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [fireStart]);

  return fireStart === null ? null : Math.max(0, now - fireStart);
}
