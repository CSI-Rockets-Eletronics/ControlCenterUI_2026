import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * Channel-based PT/TC data for the Sensors screen.
 *
 * FW2026 streams every channel whether or not a sensor is plugged in
 * (FW2026_PLAN.md: FsPtsPacket `psi[16]`, FsTcsPacket `tc_c[6]`, plus
 * `pt_present_mask` / `tc_open_mask`). The UI only sees channels; which
 * channel goes on which graph is chosen here, not in firmware.
 *
 * Data enters through `ingestPts` / `ingestTcs`. Today a mock source calls
 * them; once the firmware lands, the backend connection calls them instead.
 */

export const PT_COUNT = 16;
export const TC_COUNT = 6;
/** Seconds of history kept per channel. */
export const HISTORY_S = 30;

export type SensorKind = "pt" | "tc";

export interface ChannelSample {
  /** Seconds, monotonic. */
  t: number;
  value: number;
}

export const channelId = (kind: SensorKind, index: number) => `${kind}${index}`;

export const defaultChannelName = (kind: SensorKind, index: number) =>
  `${kind === "pt" ? "PT" : "TC"} ${index + 1}`;

export const channelCount = (kind: SensorKind) =>
  kind === "pt" ? PT_COUNT : TC_COUNT;

const CHANNEL_COLORS = [
  "#3b82f6",
  "#ef4444",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#6366f1",
  "#84cc16",
  "#06b6d4",
  "#e11d48",
  "#a855f7",
  "#eab308",
  "#22c55e",
  "#0ea5e9",
];
export const channelColor = (index: number) =>
  CHANNEL_COLORS[index % CHANNEL_COLORS.length];

// ---------------------------------------------------------------------------
// Live data (not persisted)

interface LiveState {
  /** History per channel, keyed by channelId. */
  history: Record<string, ChannelSample[]>;
  /** Bit N set = PT channel N has a sensor (output volts look real). */
  ptPresentMask: number;
  /** Bit N set = TC channel N reads open (nothing connected). */
  tcOpenMask: number;
  /** Bumped on every ingest; charts throttle on it. */
  version: number;
  ingestPts: (t: number, psi: number[], ptPresentMask: number) => void;
  ingestTcs: (t: number, tcC: number[], tcOpenMask: number) => void;
}

const appendAll = (
  history: Record<string, ChannelSample[]>,
  kind: SensorKind,
  t: number,
  values: number[],
) => {
  const next = { ...history };
  values.forEach((value, i) => {
    const id = channelId(kind, i);
    const prev = next[id] ?? [];
    let start = 0;
    while (start < prev.length && prev[start].t < t - HISTORY_S) start++;
    next[id] = [...prev.slice(start), { t, value }];
  });
  return next;
};

export const useSensorLiveStore = create<LiveState>()((set) => ({
  history: {},
  ptPresentMask: 0,
  tcOpenMask: 0,
  version: 0,
  ingestPts: (t, psi, ptPresentMask) =>
    set((s) => ({
      history: appendAll(s.history, "pt", t, psi),
      ptPresentMask,
      version: s.version + 1,
    })),
  ingestTcs: (t, tcC, tcOpenMask) =>
    set((s) => ({
      history: appendAll(s.history, "tc", t, tcC),
      tcOpenMask,
      version: s.version + 1,
    })),
}));

export const isConnected = (
  kind: SensorKind,
  index: number,
  ptPresentMask: number,
  tcOpenMask: number,
) =>
  kind === "pt"
    ? (ptPresentMask & (1 << index)) !== 0
    : (tcOpenMask & (1 << index)) === 0;

// ---------------------------------------------------------------------------
// Layout: which channels have a graph, in display order (persisted per browser)

interface LayoutState {
  /** active[kind] = channel indices that have a graph, in display order. */
  active: Record<SensorKind, number[]>;
  /** Click a channel: add its graph at the end, or remove it. */
  toggle: (kind: SensorKind, channel: number) => void;
  /** Drag a graph: move `channel` to the slot currently held by `before`. */
  move: (kind: SensorKind, channel: number, before: number) => void;
  /** Put graphs (and Total-view lines/readings) back in channel-number order. */
  sortByNumber: (kind: SensorKind) => void;
  /** Hide every graph in this panel. */
  clearAll: (kind: SensorKind) => void;
  /** "separate" = one graph per channel; "total" = all on one graph. */
  view: Record<SensorKind, SensorView>;
  toggleView: (kind: SensorKind) => void;
}

export type SensorView = "separate" | "total";

export const useSensorLayoutStore = create<LayoutState>()(
  persist(
    (set) => ({
      active: { pt: [], tc: [] },
      view: { pt: "separate", tc: "separate" },
      clearAll: (kind) => set((s) => ({ active: { ...s.active, [kind]: [] } })),
      sortByNumber: (kind) =>
        set((s) => ({
          active: {
            ...s.active,
            [kind]: [...s.active[kind]].sort((a, b) => a - b),
          },
        })),
      toggleView: (kind) =>
        set((s) => ({
          view: {
            ...s.view,
            [kind]: s.view[kind] === "total" ? "separate" : "total",
          },
        })),
      toggle: (kind, channel) =>
        set((s) => {
          const list = s.active[kind];
          return {
            active: {
              ...s.active,
              [kind]: list.includes(channel)
                ? list.filter((c) => c !== channel)
                : [...list, channel],
            },
          };
        }),
      move: (kind, channel, before) =>
        set((s) => {
          const list = s.active[kind];
          const from = list.indexOf(channel);
          const to = list.indexOf(before);
          if (from < 0 || to < 0 || from === to) return s;
          const next = [...list];
          next.splice(from, 1);
          next.splice(to, 0, channel);
          return { active: { ...s.active, [kind]: next } };
        }),
    }),
    {
      name: "sensorLayout",
      version: 2,
      // localStorage can throw (blocked storage); fall back to in-memory
      storage: createJSONStorage(() => {
        try {
          localStorage.setItem("__probe", "1");
          localStorage.removeItem("__probe");
          return localStorage;
        } catch {
          const mem = new Map<string, string>();
          return {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => void mem.set(k, v),
            removeItem: (k) => void mem.delete(k),
          };
        }
      }),
      // drop anything malformed or from the old multi-channel-graph layout
      merge: (persisted, current) => {
        const p = persisted as Partial<LayoutState> | undefined;
        const clean = (kind: SensorKind) =>
          Array.isArray(p?.active?.[kind])
            ? [
                ...new Set(
                  p.active[kind].filter(
                    (c) =>
                      Number.isInteger(c) && c >= 0 && c < channelCount(kind),
                  ),
                ),
              ]
            : [];
        const view = (kind: SensorKind): SensorView =>
          p?.view?.[kind] === "total" ? "total" : "separate";
        return {
          ...current,
          active: { pt: clean("pt"), tc: clean("tc") },
          view: { pt: view("pt"), tc: view("tc") },
        };
      },
    },
  ),
);

// ---------------------------------------------------------------------------
// Mock source: stands in for FsPtsPacket / FsTcsPacket until FW2026 lands.

/** PT channels 0-9 plugged in, 10-15 empty. */
const MOCK_PT_PRESENT = 0b0000001111111111;
/** TC channels 4-5 open. */
const MOCK_TC_OPEN = 0b110000;

let mockTimer: ReturnType<typeof setInterval> | null = null;
// One clock for the page's life: restarting the source must not send time
// backwards, or new samples land behind the old history.
const t0 = performance.now();
let mockUsers = 0;

export function startMockSensorSource() {
  mockUsers++;
  if (mockTimer) return;
  let tick = 0;
  mockTimer = setInterval(() => {
    const t = (performance.now() - t0) / 1000;
    const { ingestPts, ingestTcs } = useSensorLiveStore.getState();
    const psi = Array.from({ length: PT_COUNT }, (_, i) =>
      MOCK_PT_PRESENT & (1 << i)
        ? 200 +
          i * 180 +
          40 * Math.sin(t * (0.3 + i * 0.07) + i) +
          (Math.random() - 0.5) * 6
        : (Math.random() - 0.5) * 2,
    );
    ingestPts(t, psi, MOCK_PT_PRESENT);
    // TCs at 10 Hz (every other 20 Hz PT tick)
    if (tick++ % 2 === 0) {
      const tcC = Array.from({ length: TC_COUNT }, (_, i) =>
        MOCK_TC_OPEN & (1 << i)
          ? 0
          : 20 + i * 4 + 3 * Math.sin(t * 0.2 + i) + (Math.random() - 0.5),
      );
      ingestTcs(t, tcC, MOCK_TC_OPEN);
    }
  }, 50);
}

export function stopMockSensorSource() {
  mockUsers = Math.max(0, mockUsers - 1);
  if (mockUsers === 0 && mockTimer) {
    clearInterval(mockTimer);
    mockTimer = null;
  }
}
