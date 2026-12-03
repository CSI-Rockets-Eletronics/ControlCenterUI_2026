/* eslint-disable react-perf/jsx-no-new-function-as-prop */
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  useLaunchMachineActorRef,
  useLaunchMachineSelector,
} from "@/components/launchMachineProvider";
import { useFireElapsed } from "@/hooks/useFireElapsed";
import {
  FIRE_IGNITER_BACKUP_ON_MS,
  FIRE_IGNITER_ON_MS,
  FIRE_RUN_OPEN_MS,
  formatCountdown,
} from "@/lib/fireSequence";
import { DEVICES, type FsCommandMessage } from "@/lib/serverSchemas";
import { fsStateToCommand } from "@/lib/serverSchemaUtils";
import { useViewPrefsStore } from "@/stores/viewPrefsStore";

const FIRING_CHECKS = [
  { key: "calibration", label: "Calibration" },
  { key: "operation", label: "Operation" },
  { key: "fire", label: "Fire" },
] as const;

type FiringCheckKey = (typeof FIRING_CHECKS)[number]["key"];

const RELAYS = [
  { key: "gn2_drain", label: "GN2 Drain" },
  { key: "gn2_fill", label: "GN2 Fill" },
  { key: "lox_fill", label: "LOX Fill" },
  { key: "lox_disconnect", label: "LOX Disconnect" },
  { key: "depress", label: "Depress" },
] as const;

const FIRING_RELAYS = [
  { key: "press_pilot", label: "Press Pilot" },
  { key: "run", label: "Run" },
  { key: "igniter", label: "Igniter" },
  { key: "igniter_backup", label: "Igniter Backup" },
] as const;

// During FIRE, a closed tile counts down to when the sequence opens it. The
// tile still shows OPEN only once the station reports the relay open.
const FIRE_COUNTDOWN_TARGETS: Partial<
  Record<(typeof FIRING_RELAYS)[number]["key"], number>
> = {
  run: FIRE_RUN_OPEN_MS,
  igniter: FIRE_IGNITER_ON_MS,
  igniter_backup: FIRE_IGNITER_BACKUP_ON_MS,
};

type RelayKey =
  | (typeof RELAYS)[number]["key"]
  | (typeof FIRING_RELAYS)[number]["key"];

/** Station state commands (moved here from Command center for the new view). */
const STATE_BUTTONS = [
  { command: "STATE_STANDBY", label: "Idle Standby" },
  { command: "STATE_GN2_STANDBY", label: "GN2 Standby" },
  { command: "STATE_GN2_FILL", label: "GN2 Fill" },
] as const;

const StateButton = memo(function StateButton({
  command,
  label,
}: (typeof STATE_BUTTONS)[number]) {
  const actorRef = useLaunchMachineActorRef();
  const isActive = useLaunchMachineSelector((state) => {
    const fsState = state.context.deviceStates.fsState?.data.state;
    return !!fsState && fsStateToCommand(fsState) === command;
  });
  const canSend = useLaunchMachineSelector((state) =>
    state.can({ type: "SEND_FS_COMMAND", value: { command } }),
  );

  return (
    <button
      onClick={() =>
        actorRef.send({ type: "SEND_FS_COMMAND", value: { command } })
      }
      disabled={!canSend}
      className={[
        "rounded-card border-2 transition-all flex flex-col items-center justify-center p-2",
        isActive
          ? "ui-active"
          : "bg-gray-bg-2 border-transparent text-gray-text",
        !canSend && !isActive
          ? "cursor-not-allowed opacity-50"
          : isActive
            ? "cursor-default"
            : "cursor-pointer hover:bg-gray-el-bg-hover",
      ].join(" ")}
    >
      <div className="text-sm font-medium leading-tight text-center">
        {label}
      </div>
    </button>
  );
});

const RECAL_TRANSDUCERS = {
  device: DEVICES.firingStation,
  data: { command: "RECALIBRATE_TRANSDUCERS" } satisfies FsCommandMessage,
};
const RECAL_LOAD_CELLS = [
  { device: DEVICES.loadCell1, data: "calibrate" },
  { device: DEVICES.loadCell2, data: "calibrate" },
];

/** Zeroing buttons. Transducers zero against current pressure, so only
 *  recalibrate them with the lines vented. */
const RECALIBRATE_BUTTONS = [
  {
    key: "all",
    label: "Recalibrate all",
    messages: [RECAL_TRANSDUCERS, ...RECAL_LOAD_CELLS],
  },
  {
    key: "load_cells",
    label: "Recalibrate load cells",
    messages: RECAL_LOAD_CELLS,
  },
  {
    key: "transducers",
    label: "Recalibrate transducers",
    messages: [RECAL_TRANSDUCERS],
  },
] as const;

type RecalibrateButton = (typeof RECALIBRATE_BUTTONS)[number];

const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

/**
 * Same look as the "Switch to live hardware?" dialog. Cancel has focus,
 * so Enter or Esc never recalibrates by accident.
 */
const ConfirmRecalibrateDialog = memo(function ConfirmRecalibrateDialog({
  label,
  onCancel,
  onConfirm,
}: {
  label: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center z-[60] bg-black/50"
      onMouseDown={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-recal-title"
        aria-describedby="confirm-recal-body"
        onMouseDown={stopPropagation}
        className="w-full max-w-md p-6 rounded-lg ui-section"
      >
        <h2 id="confirm-recal-title" className="mb-2 ui-section-title">
          {label}?
        </h2>
        <p id="confirm-recal-body" className="mb-5 text-sm text-gray-text-dim">
          This sets the current reading as zero. Only recalibrate with no load
          on the stand and the lines vented.
        </p>
        <div className="flex justify-end gap-2">
          <button
            ref={cancelRef}
            onClick={onCancel}
            className="h-10 px-4 text-sm font-semibold rounded-lg ui-selected"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="h-10 px-4 text-sm font-semibold text-white rounded-lg bg-red-solid hover:bg-red-solid-hover"
          >
            {label}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
});

const RecalibrateColumn = memo(function RecalibrateColumn({
  className,
}: {
  className: string;
}) {
  const actorRef = useLaunchMachineActorRef();
  const canSend = useLaunchMachineSelector((state) =>
    state.can({ type: "SEND_MANUAL_MESSAGES", messages: [] }),
  );
  const confirmRecalibration = useViewPrefsStore((s) => s.confirmRecalibration);
  const [pending, setPending] = useState<RecalibrateButton | null>(null);

  const send = useCallback(
    (b: RecalibrateButton) =>
      actorRef.send({
        type: "SEND_MANUAL_MESSAGES",
        messages: [...b.messages],
      }),
    [actorRef],
  );
  const cancel = useCallback(() => setPending(null), []);
  const confirm = useCallback(() => {
    if (pending) send(pending);
    setPending(null);
  }, [pending, send]);

  const renderButton = (b: RecalibrateButton) => (
    <button
      key={b.key}
      onClick={() => (confirmRecalibration ? setPending(b) : send(b))}
      disabled={!canSend}
      className={[
        "flex-1 rounded-card transition-all flex items-center justify-center p-1.5 bg-gray-bg-2 text-gray-text",
        canSend
          ? "cursor-pointer hover:bg-gray-el-bg-hover"
          : "cursor-not-allowed opacity-50",
      ].join(" ")}
    >
      <div className="font-medium leading-tight text-center text-[13px]">
        {b.label}
      </div>
    </button>
  );

  return (
    <>
      {pending && (
        <ConfirmRecalibrateDialog
          label={pending.label}
          onCancel={cancel}
          onConfirm={confirm}
        />
      )}
      {/* "Recalibrate all" heads a thick white frame; the two partial
          recalibrations sit inside it on panel gray (rounded on all corners). */}
      <div
        className={`flex flex-col gap-1 p-1 bg-gray-bg-2 rounded-card ${className}`}
      >
        {renderButton(RECALIBRATE_BUTTONS[0])}
        <div className="flex flex-col flex-[2] gap-1.5 p-1.5 rounded-card bg-[rgb(var(--gray-section))]">
          {RECALIBRATE_BUTTONS.slice(1).map(renderButton)}
        </div>
      </div>
    </>
  );
});

export const RelayControlPanel = memo(function RelayControlPanel() {
  const actorRef = useLaunchMachineActorRef();

  const relayStates = useLaunchMachineSelector(
    (state) => state.context.deviceStates.fsState?.data,
  );

  const fsState = useLaunchMachineSelector(
    (state) => state.context.deviceStates.fsState?.data.state,
  );

  const isEnginePrime = fsState === "ENGINE_PRIME";

  // Time into the automatic FIRE sequence, for the "T-5.0s" / "IN 1.1s" tile countdowns.
  const fireElapsed = useFireElapsed();

  const handleToggle = useCallback(
    (relayKey: RelayKey) => {
      if (!relayStates) return;

      const command = {
        command: "STATE_CUSTOM" as const,
        gn2_drain:
          relayKey === "gn2_drain"
            ? !relayStates.gn2_drain
            : relayStates.gn2_drain,
        gn2_fill:
          relayKey === "gn2_fill"
            ? !relayStates.gn2_fill
            : relayStates.gn2_fill,
        lox_fill:
          relayKey === "lox_fill"
            ? !relayStates.lox_fill
            : relayStates.lox_fill,
        lox_disconnect:
          relayKey === "lox_disconnect"
            ? !relayStates.lox_disconnect
            : relayStates.lox_disconnect,
        depress:
          relayKey === "depress" ? !relayStates.depress : relayStates.depress,
        press_pilot:
          relayKey === "press_pilot"
            ? !relayStates.press_pilot
            : relayStates.press_pilot,
        run: relayKey === "run" ? !relayStates.run : relayStates.run,
        igniter:
          relayKey === "igniter" ? !relayStates.igniter : relayStates.igniter,
        igniter_backup:
          relayKey === "igniter_backup"
            ? !relayStates.igniter_backup
            : relayStates.igniter_backup,
      };

      actorRef.send({
        type: "SEND_MANUAL_MESSAGES",
        messages: [
          {
            device: DEVICES.firingStation,
            data: command,
          },
        ],
      });
    },
    [actorRef, relayStates],
  );

  const handleFsCommand = useCallback(
    (command: "STATE_ENGINE_PRIME" | "STATE_FIRE" | "STATE_ABORT") => {
      actorRef.send({
        type: "SEND_FS_COMMAND",
        value: { command },
      });
    },
    [actorRef],
  );

  const canSend = useLaunchMachineSelector((state) =>
    state.can({ type: "SEND_MANUAL_MESSAGES", messages: [] }),
  );

  const canSendFsCommand = useLaunchMachineSelector((state) =>
    state.can({
      type: "SEND_FS_COMMAND",
      value: { command: "STATE_FIRE" },
    }),
  );

  // ABORT never needs arming and is allowed in every station state.
  const canAbort = useLaunchMachineSelector((state) =>
    state.can({
      type: "SEND_FS_COMMAND",
      value: { command: "STATE_ABORT" },
    }),
  );

  const [checks, setChecks] = useState<Record<FiringCheckKey, boolean>>({
    calibration: false,
    operation: false,
    fire: false,
  });

  // ABORT disarms: reset the arming switches so FIRE needs re-arming
  useEffect(() => {
    if (fsState === "ABORT")
      setChecks({ calibration: false, operation: false, fire: false });
  }, [fsState]);

  const allChecked = Object.values(checks).every(Boolean);
  const oldView = useViewPrefsStore((s) => s.oldView);

  const handleCheck = useCallback((key: FiringCheckKey) => {
    setChecks((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const renderRelayButton = (relay: { key: RelayKey; label: string }) => {
    const isOn = relayStates?.[relay.key] ?? false;
    const canToggle = canSend && relayStates !== undefined;

    return (
      <button
        key={relay.key}
        onClick={() => handleToggle(relay.key)}
        disabled={!canToggle}
        className={[
          "rounded-card border-2 transition-all flex flex-col items-center justify-center p-1.5",
          isOn ? "ui-active" : "bg-gray-bg-2 border-transparent text-gray-text",
          !canToggle
            ? // keep open valves at full color so their state stays readable
              `cursor-not-allowed ${isOn ? "" : "opacity-50"}`
            : isOn
              ? "cursor-pointer"
              : "cursor-pointer hover:bg-gray-el-bg-hover",
        ].join(" ")}
      >
        <div
          className={`w-3 h-3 rounded-full mb-1 ${
            isOn ? "ui-dot-on" : "bg-red-solid"
          }`}
        />
        <div className="font-semibold leading-tight text-center text-[13px]">
          {relay.label}
        </div>
        <div className="font-medium text-[13px] opacity-70">
          {isOn ? "OPEN" : "CLOSED"}
        </div>
      </button>
    );
  };

  return (
    <div className="flex flex-row h-full gap-2">
      <div
        className="flex flex-col p-4 ui-section"
        style={{ flexBasis: "40%", flexShrink: 0 }}
      >
        <h2 className="mb-3 ui-section-title">Manual relay control</h2>
        <div className="flex-1 grid grid-cols-5 grid-rows-1 gap-2">
          {RELAYS.map((relay) => renderRelayButton(relay))}
        </div>
      </div>

      <div className="flex flex-col flex-1 p-4 ui-section">
        <h2 className="mb-3 ui-section-title">Firing control</h2>

        <div className="flex flex-col flex-1 gap-2">
          {/* 12 columns (2 per action-row button): arming = 3 (1.5 buttons),
              recalibrate = 3 (1.5 buttons), relays = 6 (old view: 1 / 2 of 3, recalibrate inside the 2) */}
          <div
            className={`grid flex-1 gap-2 min-h-[150px] ${oldView ? "grid-cols-3" : "grid-cols-12"}`}
          >
            {/* Arming: all three on = ARMED, which unlocks the firing relays */}
            <div
              className={`flex flex-col justify-between p-1.5 bg-gray-bg-2 rounded-card ${oldView ? "col-span-1" : "col-span-3"}`}
            >
              <div className="flex items-center px-2 pt-1 gap-1.5">
                <div
                  className={`w-2 h-2 rounded-full ${
                    allChecked ? "ui-dot-on" : "bg-red-solid"
                  }`}
                />
                <span
                  className={`text-xs font-bold tracking-widest ${
                    allChecked ? "text-gray-text" : "text-gray-text-dim"
                  }`}
                >
                  {allChecked ? "ARMED" : "SAFE"}
                </span>
              </div>
              {FIRING_CHECKS.map((check) => {
                const on = checks[check.key];
                return (
                  <button
                    key={check.key}
                    type="button"
                    role="switch"
                    aria-checked={on}
                    onClick={() => handleCheck(check.key)}
                    className="flex items-center justify-between w-full px-2 py-2 text-sm font-medium rounded-md text-gray-text hover:bg-gray-el-bg-hover"
                  >
                    {check.label}
                    <span
                      className={`relative w-9 h-5 rounded-md ${
                        on ? "ui-dot-on" : "bg-gray-border-hover"
                      }`}
                    >
                      <span
                        className={`absolute top-[3px] left-[3px] w-3.5 h-3.5 rounded bg-white ${
                          on ? "translate-x-4" : ""
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
            {!oldView && <RecalibrateColumn className="col-span-3" />}
            <div
              className={`grid gap-2 ${oldView ? "col-span-2 grid-cols-3" : "col-span-6 grid-cols-1"}`}
            >
              {oldView && <RecalibrateColumn className="col-span-1" />}
              <div
                className={`grid grid-cols-2 grid-rows-2 gap-2 ${oldView ? "col-span-2" : ""}`}
              >
                {FIRING_RELAYS.map((relay) => {
                  const isOn = relayStates?.[relay.key] ?? false;
                  const canToggle =
                    canSend && relayStates !== undefined && allChecked;

                  return (
                    <button
                      key={relay.key}
                      onClick={() => handleToggle(relay.key)}
                      disabled={!canToggle}
                      className={[
                        "rounded-card border-2 transition-all flex flex-col items-center justify-center p-1.5",
                        isOn
                          ? "ui-active"
                          : "bg-gray-bg-2 border-transparent text-gray-text",
                        !canToggle
                          ? `cursor-not-allowed ${isOn ? "" : "opacity-50"}`
                          : isOn
                            ? "cursor-pointer"
                            : "cursor-pointer hover:bg-gray-el-bg-hover",
                      ].join(" ")}
                    >
                      <div
                        className={`w-3 h-3 rounded-full mb-1 ${
                          isOn ? "ui-dot-on" : "bg-red-solid"
                        }`}
                      />
                      <div className="font-medium leading-tight text-center text-[13px]">
                        {relay.label}
                      </div>
                      {(() => {
                        const opensAt = FIRE_COUNTDOWN_TARGETS[relay.key];
                        const remaining =
                          !isOn && fireElapsed !== null && opensAt !== undefined
                            ? opensAt - fireElapsed
                            : null;
                        if (remaining !== null && remaining > 0) {
                          return (
                            <div
                              className={`font-mono font-bold tabular-nums text-[13px] ${
                                relay.key === "run" && remaining <= 3000
                                  ? "text-red-text"
                                  : "text-yellow-text"
                              }`}
                            >
                              {/* T-0 is run open; igniters happen
                                  before it, so they read "IN" instead */}
                              {relay.key === "run" ? "T-" : "IN "}
                              {formatCountdown(remaining)}
                            </div>
                          );
                        }
                        return (
                          <div className="font-medium text-[13px] opacity-70">
                            {isOn ? "OPEN" : "CLOSED"}
                          </div>
                        );
                      })()}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className={`grid gap-2 auto-rows-[44px] ${oldView ? "grid-cols-3" : "grid-cols-6"}`}
          >
            {/* In the old view these live in Command center instead */}
            {!oldView &&
              STATE_BUTTONS.map((b) => <StateButton key={b.command} {...b} />)}
            <button
              onClick={() => handleFsCommand("STATE_ENGINE_PRIME")}
              disabled={!canSendFsCommand || !allChecked}
              className={[
                "rounded-card border-2 transition-all flex flex-col items-center justify-center p-2",
                "bg-gray-bg-2 border-transparent text-gray-text",
                !canSendFsCommand || !allChecked
                  ? "cursor-not-allowed opacity-50"
                  : "cursor-pointer hover:bg-gray-el-bg-hover",
              ].join(" ")}
            >
              <div className="text-sm font-medium leading-tight text-center">
                Engine Prime
              </div>
            </button>

            <button
              onClick={() => handleFsCommand("STATE_FIRE")}
              // Arming is always required. ENGINE_PRIME only bypasses the
              // launch machine's state check, never the arming switches.
              disabled={!allChecked || (!isEnginePrime && !canSendFsCommand)}
              className={[
                "rounded-card border-2 transition-all flex flex-col items-center justify-center p-2",
                "bg-gray-bg-2 border-transparent text-gray-text",
                !allChecked || (!isEnginePrime && !canSendFsCommand)
                  ? "cursor-not-allowed opacity-50"
                  : "cursor-pointer hover:bg-gray-el-bg-hover",
              ].join(" ")}
            >
              <div className="text-sm font-medium leading-tight text-center">
                Fire
              </div>
            </button>

            <button
              onClick={() => handleFsCommand("STATE_ABORT")}
              disabled={!canAbort}
              className={[
                "rounded-card border-2 transition-all flex flex-col items-center justify-center p-2",
                "bg-gray-bg-2 border-transparent text-gray-text",
                !canAbort
                  ? "cursor-not-allowed opacity-50"
                  : "cursor-pointer hover:bg-gray-el-bg-hover",
              ].join(" ")}
            >
              <div className="text-sm font-medium leading-tight text-center">
                Abort
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
