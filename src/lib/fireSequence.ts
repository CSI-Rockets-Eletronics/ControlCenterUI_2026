// Automatic FIRE sequence timing, measured from entering the FIRE state.
// Must match the constants in avionics-software main/devices/dev_fs_relays.h.
// The board does not report these, so a firmware change needs a change here.
export const FIRE_IGNITER_ON_MS = 3000; // kFireIgniterOnDelayMs
export const FIRE_IGNITER_OFF_MS = 3500; // kFireIgniterOffDelayMs (500ms pulse)
export const FIRE_IGNITER_BACKUP_ON_MS = 4000; // primary on + 1000ms
export const FIRE_IGNITER_BACKUP_OFF_MS = 4500; // primary off + 1000ms
export const FIRE_RUN_OPEN_MS = 10000; // kFireRunOpenDelayMs
export const FIRE_BACK_TO_STANDBY_MS = 30000; // kFireBackToStandbyDelayMs

/** Remaining time as "6.2s", rounded up to the tenth so it never reads 0.0 early. */
export function formatCountdown(remainingMs: number): string {
  const tenths = Math.max(0, Math.ceil(remainingMs / 100));
  return `${(tenths / 10).toFixed(1)}s`;
}
