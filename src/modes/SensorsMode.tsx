/* eslint-disable react-perf/jsx-no-new-function-as-prop */
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  channelColor,
  channelCount,
  defaultChannelName,
  HISTORY_S,
  isConnected,
  type SensorKind,
  startMockSensorSource,
  stopMockSensorSource,
  useSensorLayoutStore,
  useSensorLiveStore,
} from "@/stores/sensorStore";

const UNIT: Record<SensorKind, string> = { pt: "psi", tc: "°C" };
const DRAG_TYPE = "application/x-sensor-graph";

/** Re-render at most every `ms` while live data flows. */
function useThrottledVersion(ms = 200) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let pending = false;
    const unsub = useSensorLiveStore.subscribe(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        setV((x) => x + 1);
      }, ms);
    });
    return unsub;
  }, [ms]);
  return v;
}

const latest = (kind: SensorKind, index: number) => {
  const h = useSensorLiveStore.getState().history[`${kind}${index}`];
  return h?.[h.length - 1]?.value;
};

const formatValue = (kind: SensorKind, v: number | undefined) =>
  v === undefined ? "—" : v.toFixed(kind === "pt" ? 0 : 1);

// ---------------------------------------------------------------------------
// Channel chips: click to show / hide that channel's graph

const ChannelChip = memo(function ChannelChip({
  kind,
  index,
  connected,
  on,
}: {
  kind: SensorKind;
  index: number;
  connected: boolean;
  on: boolean;
}) {
  useThrottledVersion(250);
  const toggle = useSensorLayoutStore((s) => s.toggle);
  const value = latest(kind, index);

  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => toggle(kind, index)}
      title={
        connected
          ? on
            ? "Hide graph"
            : "Show graph"
          : "No sensor detected on this channel"
      }
      className={`flex items-center gap-2 rounded-card border-2 px-2.5 py-2 text-left transition-all ${
        on
          ? "ui-active"
          : "border-transparent bg-gray-bg-2 text-gray-text hover:bg-gray-el-bg-hover"
      } ${connected || on ? "" : "opacity-50"}`}
    >
      <span
        className="flex-shrink-0 rounded-full h-2.5 w-2.5"
        style={{
          backgroundColor: connected ? channelColor(index) : "transparent",
          border: connected
            ? undefined
            : "1.5px solid rgb(var(--gray-text-dim))",
        }}
      />
      <span className="font-medium whitespace-nowrap text-[0.8125rem]">
        {defaultChannelName(kind, index)}
      </span>
      <span className="ml-auto font-medium whitespace-nowrap text-[0.8125rem] tabular-nums opacity-70">
        {connected ? formatValue(kind, value) : "empty"}
      </span>
    </button>
  );
});

const ChannelPool = memo(function ChannelPool({ kind }: { kind: SensorKind }) {
  const ptPresentMask = useSensorLiveStore((s) => s.ptPresentMask);
  const tcOpenMask = useSensorLiveStore((s) => s.tcOpenMask);
  const active = useSensorLayoutStore((s) => s.active[kind]);

  return (
    <div
      className={`grid gap-2 ${kind === "pt" ? "grid-cols-4" : "grid-cols-3"}`}
    >
      {Array.from({ length: channelCount(kind) }, (_, i) => (
        <ChannelChip
          key={i}
          kind={kind}
          index={i}
          connected={isConnected(kind, i, ptPresentMask, tcOpenMask)}
          on={active.includes(i)}
        />
      ))}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Graphs: one per active channel; drag one onto another to reorder

const chartMargin = { top: 5, right: 10, left: 0, bottom: 0 };
const axisTick = { fill: "#64748b", fontSize: "0.6875rem" };
const tooltipContentStyle = {
  backgroundColor: "rgb(var(--gray-bg-1))",
  border: "none",
  borderRadius: "0.5rem",
  fontSize: "0.75rem",
};
const tooltipLabelStyle = { color: "rgb(var(--gray-text-dim))" };
/** Row height = one third of the panel, minus the two gap-2 (0.5rem) gaps. */
const GRAPH_GRID_STYLE = { gridAutoRows: "calc((100% - 1rem) / 3)" };
const xDomain: [number, number] = [0, HISTORY_S];
const yDomain: [string, string] = ["auto", "auto"];
const tickFormatter = (v: number) => `${v.toFixed(0)}s`;
const labelFormatter = (v: number) => `${v.toFixed(1)}s ago`;

/** Small × that hides a channel's graph (same as clicking its chip off). */

const ICON_PROPS = {
  width: 14,
  height: 14,
  viewBox: "0 0 14 14",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

/** Same expand / close icons as the Live telemetry cards. */
const IconButton = memo(function IconButton({
  label,
  title,
  onClick,
  icon,
}: {
  label: string;
  title: string;
  onClick: () => void;
  icon: "expand" | "close";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      draggable={false}
      aria-label={label}
      title={title}
      className="flex items-center justify-center w-5 h-5 rounded text-gray-text-dim hover:bg-gray-el-bg-hover hover:text-gray-text"
    >
      {icon === "close" ? (
        <svg {...ICON_PROPS}>
          <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
        </svg>
      ) : (
        <svg {...ICON_PROPS}>
          <path d="M8.5 2.5h3v3M11.5 2.5 8 6M5.5 11.5h-3v-3M2.5 11.5 6 8" />
        </svg>
      )}
    </button>
  );
});

const CloseButton = memo(function CloseButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <IconButton icon="close" label={label} title={label} onClick={onClick} />
  );
});

const noop = () => {};

const SensorGraph = memo(function SensorGraph({
  kind,
  channel,
  dragging = null,
  onDragState = noop,
  onExpand,
  onClosePopup,
}: {
  kind: SensorKind;
  channel: number;
  dragging?: number | null;
  onDragState?: (channel: number | null) => void;
  onExpand?: () => void;
  /** Set when shown in the expanded popup: no dragging, close instead of hide. */
  onClosePopup?: () => void;
}) {
  const inPopup = onClosePopup !== undefined;
  const move = useSensorLayoutStore((s) => s.move);
  const toggle = useSensorLayoutStore((s) => s.toggle);
  const version = useThrottledVersion(200);
  const [over, setOver] = useState(false);

  const data = useMemo(() => {
    void version;
    const h = useSensorLiveStore.getState().history[`${kind}${channel}`] ?? [];
    if (h.length === 0) return [];
    const now = h[h.length - 1].t;
    const step = Math.max(1, Math.floor(h.length / 300));
    const rows: { time: number; value: number }[] = [];
    for (let i = 0; i < h.length; i += step)
      rows.push({ time: now - h[i].t, value: h[i].value });
    return rows;
  }, [kind, channel, version]);

  const value = data[data.length - 1]?.value;
  const name = defaultChannelName(kind, channel);
  const color = channelColor(channel);
  const isDragged = dragging === channel;

  const tooltipFormatter = useCallback(
    (v: number) => [`${v.toFixed(kind === "pt" ? 1 : 2)} ${UNIT[kind]}`, name],
    [kind, name],
  );

  return (
    <div
      draggable={!inPopup}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, String(channel));
        e.dataTransfer.effectAllowed = "move";
        onDragState(channel);
      }}
      onDragEnd={() => onDragState(null)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!isDragged) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (!raw) return;
        e.preventDefault();
        move(kind, Number(raw), channel);
      }}
      className={`flex min-h-0 flex-col rounded-card border-2 p-3 ui-card transition-all ${
        inPopup ? "h-full" : "cursor-grab active:cursor-grabbing"
      } ${
        over ? "border-gray-text-dim" : "border-transparent"
      } ${isDragged ? "opacity-40" : ""}`}
    >
      <div className="flex items-center mb-1 gap-2">
        <span
          className="rounded-full h-2.5 w-2.5"
          style={{ backgroundColor: color }}
        />
        <span className="font-medium text-[0.8125rem] text-gray-text">
          {name}
        </span>
        <span className="ml-auto font-medium text-[0.8125rem] tabular-nums text-gray-text">
          {formatValue(kind, value)}{" "}
          <span className="text-gray-text-dim">{UNIT[kind]}</span>
        </span>
        {inPopup ? (
          <IconButton
            icon="close"
            label={`Close ${name}`}
            title="Close (Esc)"
            onClick={onClosePopup}
          />
        ) : (
          <span className="flex items-center -mr-1">
            {onExpand && (
              <IconButton
                icon="expand"
                label={`Expand ${name}`}
                title="Expand"
                onClick={onExpand}
              />
            )}
            <CloseButton
              label={`Hide ${name}`}
              onClick={() => toggle(kind, channel)}
            />
          </span>
        )}
      </div>
      <div className="flex-1 min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={chartMargin}>
            <XAxis
              dataKey="time"
              type="number"
              domain={xDomain}
              reversed
              stroke="#94a3b8"
              tick={axisTick}
              tickFormatter={tickFormatter}
            />
            <YAxis
              stroke="#94a3b8"
              tick={axisTick}
              width={44}
              domain={yDomain}
            />
            <Tooltip
              contentStyle={tooltipContentStyle}
              labelStyle={tooltipLabelStyle}
              formatter={tooltipFormatter}
              labelFormatter={labelFormatter}
            />
            <Line
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

/** Total view: every active channel on one graph. */
const TotalGraph = memo(function TotalGraph({
  kind,
  onExpand,
  onClosePopup,
}: {
  kind: SensorKind;
  onExpand?: () => void;
  /** Set when shown in the expanded popup. */
  onClosePopup?: () => void;
}) {
  const active = useSensorLayoutStore((s) => s.active[kind]);
  const toggle = useSensorLayoutStore((s) => s.toggle);
  const version = useThrottledVersion(200);

  // One packet carries every channel, so samples share a clock and line up
  // by index from the newest end.
  const data = useMemo(() => {
    void version;
    const { history } = useSensorLiveStore.getState();
    const series = active.map((c) => history[`${kind}${c}`] ?? []);
    const len = Math.max(0, ...series.map((h) => h.length));
    const base = series.find((h) => h.length === len);
    if (!base || len === 0) return [];
    const now = base[len - 1].t;
    const step = Math.max(1, Math.floor(len / 300));
    const rows: Record<string, number>[] = [];
    for (let i = 0; i < len; i += step) {
      const row: Record<string, number> = { time: now - base[i].t };
      series.forEach((h, k) => {
        const j = h.length - len + i;
        if (j >= 0) row[`c${active[k]}`] = h[j].value;
      });
      rows.push(row);
    }
    return rows;
  }, [active, kind, version]);

  const latestRow = data[data.length - 1];

  const tooltipFormatter = useCallback(
    (v: number, key: string) => [
      `${v.toFixed(kind === "pt" ? 1 : 2)} ${UNIT[kind]}`,
      defaultChannelName(kind, Number(key.slice(1))),
    ],
    [kind],
  );

  return (
    <div className="flex flex-col flex-1 h-full min-h-0 p-3 ui-card">
      <div className="flex flex-wrap items-center mb-1 gap-x-4 gap-y-1">
        {active.map((c) => (
          <span key={c} className="inline-flex items-center gap-1.5">
            <span
              className="rounded-full h-2.5 w-2.5"
              style={{ backgroundColor: channelColor(c) }}
            />
            <span className="font-medium text-[0.8125rem] text-gray-text">
              {defaultChannelName(kind, c)}
            </span>
            <span className="font-medium text-[0.8125rem] tabular-nums text-gray-text">
              {formatValue(kind, latestRow?.[`c${c}`])}{" "}
              <span className="text-gray-text-dim">{UNIT[kind]}</span>
            </span>
            <CloseButton
              label={`Hide ${defaultChannelName(kind, c)}`}
              onClick={() => toggle(kind, c)}
            />
          </span>
        ))}
        <span className="ml-auto -mr-1">
          {onClosePopup ? (
            <IconButton
              icon="close"
              label="Close total graph"
              title="Close (Esc)"
              onClick={onClosePopup}
            />
          ) : (
            onExpand && (
              <IconButton
                icon="expand"
                label="Expand total graph"
                title="Expand"
                onClick={onExpand}
              />
            )
          )}
        </span>
      </div>
      <div className="flex-1 min-h-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={chartMargin}>
            <XAxis
              dataKey="time"
              type="number"
              domain={xDomain}
              reversed
              stroke="#94a3b8"
              tick={axisTick}
              tickFormatter={tickFormatter}
            />
            <YAxis
              stroke="#94a3b8"
              tick={axisTick}
              width={44}
              domain={yDomain}
            />
            <Tooltip
              contentStyle={tooltipContentStyle}
              labelStyle={tooltipLabelStyle}
              formatter={tooltipFormatter}
              labelFormatter={labelFormatter}
            />
            {active.map((c) => (
              <Line
                key={c}
                dataKey={`c${c}`}
                stroke={channelColor(c)}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

const SensorGraphs = memo(function SensorGraphs({
  kind,
}: {
  kind: SensorKind;
}) {
  const active = useSensorLayoutStore((s) => s.active[kind]);
  const view = useSensorLayoutStore((s) => s.view[kind]);
  const [dragging, setDragging] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | "total" | null>(null);
  const close = useCallback(() => setExpanded(null), []);

  // a hidden channel can't stay expanded
  const shown =
    expanded === "total"
      ? view === "total" && active.length > 0
        ? "total"
        : null
      : expanded !== null && active.includes(expanded)
        ? expanded
        : null;

  useEffect(() => {
    if (shown === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);

  const popup =
    shown !== null &&
    createPortal(
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-8 bg-black/50"
        onMouseDown={close}
      >
        <div
          role="dialog"
          aria-modal="true"
          onMouseDown={stopPropagation}
          className="w-full p-2 rounded-lg max-w-[87.5rem] h-[80vh] ui-section"
        >
          {shown === "total" ? (
            <TotalGraph kind={kind} onClosePopup={close} />
          ) : (
            <SensorGraph kind={kind} channel={shown} onClosePopup={close} />
          )}
        </div>
      </div>,
      document.body,
    );

  if (active.length === 0)
    return (
      <div className="flex items-center justify-center flex-1 font-medium rounded-card bg-gray-bg-2 text-[0.8125rem] text-gray-text-dim">
        Click a {kind === "pt" ? "PT" : "TC"} above to show its graph
      </div>
    );

  if (view === "total")
    return (
      <>
        <TotalGraph kind={kind} onExpand={() => setExpanded("total")} />
        {popup}
      </>
    );

  // 6 graphs (2 x 3) fill the panel exactly; more than that scrolls
  return (
    <div
      className="flex-1 min-h-0 overflow-y-auto grid grid-cols-2 gap-2"
      style={GRAPH_GRID_STYLE}
    >
      {active.map((c) => (
        <SensorGraph
          key={c}
          kind={kind}
          channel={c}
          dragging={dragging}
          onDragState={setDragging}
          onExpand={() => setExpanded(c)}
        />
      ))}
      {popup}
    </div>
  );
});

// ---------------------------------------------------------------------------

const VIEW_OPTIONS = [
  { value: "separate", label: "Separate" },
  { value: "total", label: "Total" },
] as const;

/** Separate = one graph per channel; Total = every channel on one graph. */
const ViewToggle = memo(function ViewToggle({ kind }: { kind: SensorKind }) {
  const view = useSensorLayoutStore((s) => s.view[kind]);
  const toggleView = useSensorLayoutStore((s) => s.toggleView);
  return (
    <div
      role="radiogroup"
      aria-label="Graph view"
      className="inline-flex rounded-lg p-0.5 bg-gray-el-bg gap-0.5"
    >
      {VIEW_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={view === o.value}
          onClick={() => view !== o.value && toggleView(kind)}
          className={`px-3 py-1 text-xs font-medium rounded-md transition-all ${
            view === o.value
              ? "ui-selected"
              : "text-gray-text-dim hover:text-gray-text"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
});

/** Sort graphs back into channel-number order (PT 1, PT 2, ...). */
const ReorderButton = memo(function ReorderButton({
  kind,
}: {
  kind: SensorKind;
}) {
  const active = useSensorLayoutStore((s) => s.active[kind]);
  const sortByNumber = useSensorLayoutStore((s) => s.sortByNumber);
  const sorted = active.every((c, i) => i === 0 || active[i - 1] < c);

  return (
    <button
      type="button"
      onClick={() => sortByNumber(kind)}
      disabled={sorted}
      title="Order graphs by channel number"
      className={`px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-el-bg transition-all ${
        sorted
          ? "cursor-not-allowed text-gray-text-dim opacity-50"
          : "text-gray-text hover:bg-gray-el-bg-hover"
      }`}
    >
      Reorder
    </button>
  );
});

/** Hide every graph in this panel. */
const ClearAllButton = memo(function ClearAllButton({
  kind,
}: {
  kind: SensorKind;
}) {
  const empty = useSensorLayoutStore((s) => s.active[kind].length === 0);
  const clearAll = useSensorLayoutStore((s) => s.clearAll);

  return (
    <button
      type="button"
      onClick={() => clearAll(kind)}
      disabled={empty}
      title="Hide all graphs"
      className={`px-3 py-1.5 text-xs font-medium rounded-lg bg-gray-el-bg transition-all ${
        empty
          ? "cursor-not-allowed text-gray-text-dim opacity-50"
          : "text-gray-text hover:bg-gray-el-bg-hover"
      }`}
    >
      Clear all
    </button>
  );
});

const SensorPanel = memo(function SensorPanel({
  kind,
  title,
}: {
  kind: SensorKind;
  title: string;
}) {
  return (
    <div className="flex flex-col min-h-0 p-4 gap-3 ui-section">
      <div className="flex items-center justify-between">
        <h2 className="ui-section-title">{title}</h2>
        <div className="flex items-center gap-2">
          <ClearAllButton kind={kind} />
          <ReorderButton kind={kind} />
          <ViewToggle kind={kind} />
        </div>
      </div>
      <ChannelPool kind={kind} />
      <SensorGraphs kind={kind} />
    </div>
  );
});

const BANNER_KEY = "sensorsMockBannerDismissed";

/** Dismissed for this browser session only, so it is back on the next visit. */
const MockDataBanner = memo(function MockDataBanner() {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(BANNER_KEY) === "1";
    } catch {
      return false;
    }
  });

  const dismiss = useCallback(() => {
    setDismissed(true);
    try {
      sessionStorage.setItem(BANNER_KEY, "1");
    } catch {
      // storage blocked: stays dismissed until reload
    }
  }, []);

  if (dismissed) return null;

  return (
    <div className="flex items-center flex-shrink-0 py-2 pl-3 pr-2 text-xs font-medium rounded-lg gap-2 bg-yellow-bg text-yellow-text">
      <span className="flex-1">
        Mock data. The FW2026 firmware that streams all 16 PT and 6 TC channels
        is not out yet, so these values are generated in the browser.
      </span>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        title="Dismiss"
        className="flex items-center justify-center w-5 h-5 text-sm leading-none rounded hover:bg-yellow-solid/20"
      >
        ×
      </button>
    </div>
  );
});

export const SensorsMode = memo(function SensorsMode() {
  // Mock data until FW2026 firmware streams FsPtsPacket / FsTcsPacket.
  useEffect(() => {
    startMockSensorSource();
    return stopMockSensorSource;
  }, []);

  return (
    <div className="flex flex-col h-full p-4 gap-2">
      <MockDataBanner />
      <div className="flex-1 min-h-0 grid grid-cols-2 gap-2">
        <SensorPanel kind="pt" title="Pressure transducers" />
        <SensorPanel kind="tc" title="Thermocouples" />
      </div>
    </div>
  );
});
