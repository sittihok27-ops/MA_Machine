import { type MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";

export interface TrendSample {
  time: string;
  epochMs: number;
  values: Record<string, number>;
}

export interface TrendTagMeta {
  id: string;
  name: string;
  unit: string;
  data_type: string;
}

interface TrendChartProps {
  samples: TrendSample[];
  numericTags: TrendTagMeta[];
  onClear: () => void;
}

type WindowPreset = 60 | 120 | 240; // samples at 500ms => 30s / 60s / 120s

export default function TrendChart({ samples, numericTags, onClear }: TrendChartProps) {
  const [windowSize, setWindowSize] = useState<WindowPreset>(120);
  const [paused, setPaused] = useState(false);
  const [frozenSamples, setFrozenSamples] = useState<TrendSample[]>([]);
  const [showTemp, setShowTemp] = useState(true);
  const [showSpeed, setShowSpeed] = useState(true);
  const [extraTagId, setExtraTagId] = useState<string>("");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 760, height: 320 });

  /* Keep SVG sharp and unstretched when resizing panes */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setSize({
        width: Math.max(320, Math.floor(rect.width)),
        height: Math.max(200, Math.floor(rect.height)),
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const togglePause = () => {
    if (!paused) {
      setFrozenSamples(samples);
      setPaused(true);
    } else {
      setPaused(false);
    }
  };

  const sourceSamples = paused ? frozenSamples : samples;
  const visible = useMemo(
    () => sourceSamples.slice(-windowSize),
    [sourceSamples, windowSize]
  );

  const extraTag = useMemo(
    () => numericTags.find((t) => t.id === extraTagId) ?? null,
    [numericTags, extraTagId]
  );

  const selectableExtraTags = useMemo(
    () => numericTags.filter((t) => t.id !== "MOTOR.TEMP_C" && t.id !== "CONV.SPEED_HZ"),
    [numericTags]
  );

  /* Plot area geometry */
  const pad = { top: 18, right: 54, bottom: 26, left: 48 };
  const plotW = Math.max(100, size.width - pad.left - pad.right);
  const plotH = Math.max(80, size.height - pad.top - pad.bottom);

  const xAt = (idx: number, total: number) => {
    if (total <= 1) return pad.left + plotW;
    return pad.left + (idx / (total - 1)) * plotW;
  };

  const yTemp = (v: number) => {
    const clamped = Math.max(0, Math.min(90, v));
    return pad.top + plotH - (clamped / 90) * plotH;
  };

  const ySpeed = (v: number) => {
    const clamped = Math.max(0, Math.min(60, v));
    return pad.top + plotH - (clamped / 60) * plotH;
  };

  /* Auto-scale bounds for optional 3rd pen */
  const extraRange = useMemo(() => {
    if (!extraTag || visible.length === 0) return { min: 0, max: 100 };
    const vals = visible
      .map((s) => s.values[extraTag.id])
      .filter((v): v is number => typeof v === "number");
    if (vals.length === 0) return { min: 0, max: 100 };
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    if (rawMin === rawMax) {
      return { min: Math.max(0, rawMin - 10), max: rawMax + 10 };
    }
    const margin = (rawMax - rawMin) * 0.12;
    return { min: rawMin - margin, max: rawMax + margin };
  }, [extraTag, visible]);

  const yExtra = (v: number) => {
    const span = extraRange.max - extraRange.min || 1;
    const norm = Math.max(0, Math.min(1, (v - extraRange.min) / span));
    return pad.top + plotH - norm * plotH;
  };

  const buildPath = (tagId: string, yFn: (v: number) => number) => {
    if (visible.length < 2) return "";
    const pts: string[] = [];
    visible.forEach((s, i) => {
      const val = s.values[tagId];
      if (typeof val === "number") {
        pts.push(`${pts.length === 0 ? "M" : "L"}${xAt(i, visible.length).toFixed(1)},${yFn(val).toFixed(1)}`);
      }
    });
    return pts.join(" ");
  };

  const tempPath = showTemp ? buildPath("MOTOR.TEMP_C", yTemp) : "";
  const speedPath = showSpeed ? buildPath("CONV.SPEED_HZ", ySpeed) : "";
  const extraPath = extraTag ? buildPath(extraTag.id, yExtra) : "";

  /* Stats helper */
  const getStats = (tagId: string) => {
    const vals = visible
      .map((s) => s.values[tagId])
      .filter((v): v is number => typeof v === "number");
    if (vals.length === 0) return { cur: "-", min: "-", max: "-" };
    const cur = vals[vals.length - 1];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
    return { cur: fmt(cur), min: fmt(min), max: fmt(max) };
  };

  const tempStats = getStats("MOTOR.TEMP_C");
  const speedStats = getStats("CONV.SPEED_HZ");
  const extraStats = extraTag ? getStats(extraTag.id) : null;

  /* Mouse Crosshair Tracking */
  const handleMouseMove = (e: ReactMouseEvent<SVGSVGElement>) => {
    if (visible.length < 2) {
      setHoverIdx(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left - pad.left;
    if (relX < 0 || relX > plotW) {
      setHoverIdx(null);
      return;
    }
    const ratio = relX / plotW;
    const idx = Math.round(ratio * (visible.length - 1));
    setHoverIdx(Math.max(0, Math.min(visible.length - 1, idx)));
  };

  const hoveredSample = hoverIdx !== null ? visible[hoverIdx] ?? null : null;
  const hoverX = hoverIdx !== null ? xAt(hoverIdx, visible.length) : 0;

  /* Export CSV */
  const exportCsv = () => {
    if (sourceSamples.length === 0) return;
    const headers = ["Timestamp", "MOTOR.TEMP_C", "CONV.SPEED_HZ"];
    if (extraTag) headers.push(extraTag.id);

    const rows = sourceSamples.map((s) =>
      headers
        .map((h) => (h === "Timestamp" ? s.time : s.values[h] ?? ""))
        .join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `MA_Trend_${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  /* 6 horizontal grid divisions: Temp 0..90 (step 15), Speed 0..60 (step 10) */
  const hSteps = [0, 1, 2, 3, 4, 5, 6];
  const vSteps = [0, 0.25, 0.5, 0.75, 1];
  const alarmLineY = yTemp(75);

  return (
    <div className="trend-shell">
      {/* Top Trend Toolbar */}
      <div className="subbar">
        <div className="subbar-group">
          <button
            className={`eng-btn sm ${paused ? "primary" : ""}`}
            onClick={togglePause}
          >
            {paused ? "Resume Live" : "Freeze Trace"}
          </button>

          <div className="trend-seg">
            <button
              className={`eng-btn sm ${windowSize === 60 ? "primary" : ""}`}
              onClick={() => setWindowSize(60)}
            >
              30s
            </button>
            <button
              className={`eng-btn sm ${windowSize === 120 ? "primary" : ""}`}
              onClick={() => setWindowSize(120)}
            >
              60s
            </button>
            <button
              className={`eng-btn sm ${windowSize === 240 ? "primary" : ""}`}
              onClick={() => setWindowSize(240)}
            >
              2m
            </button>
          </div>

          <select
            className="eng-select mono"
            style={{ width: 175, height: 22, fontSize: 11 }}
            value={extraTagId}
            onChange={(e) => setExtraTagId(e.target.value)}
            title="Add 3rd numeric pen"
          >
            <option value="">+ Pen 3 (Optional)</option>
            {selectableExtraTags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} {t.unit ? `(${t.unit})` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="subbar-group">
          <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
            SAMPLES: {visible.length}/{windowSize}
          </span>
          <button className="eng-btn sm" onClick={exportCsv} disabled={sourceSamples.length === 0}>
            Export CSV
          </button>
          <button
            className="eng-btn sm"
            onClick={() => {
              onClear();
              setFrozenSamples([]);
              setHoverIdx(null);
            }}
          >
            Clear
          </button>
        </div>
      </div>

      {/* Pen Legend & Live Min/Max/Cursor Strip */}
      <div className="trend-legend-bar">
        <button
          className={`trend-pen-card ${showTemp ? "active" : "muted"}`}
          onClick={() => setShowTemp((v) => !v)}
        >
          <span className="pen-swatch" style={{ background: "#d9534f" }} />
          <div className="pen-info">
            <div className="pen-title mono">MOTOR.TEMP_C (L-Axis)</div>
            <div className="pen-stats mono">
              <span>
                {hoveredSample ? "CUR" : "NOW"}:{" "}
                <strong>
                  {hoveredSample
                    ? (hoveredSample.values["MOTOR.TEMP_C"] ?? 0).toFixed(2)
                    : tempStats.cur}{" "}
                  °C
                </strong>
              </span>
              <span>MIN: {tempStats.min}</span>
              <span>MAX: {tempStats.max}</span>
            </div>
          </div>
        </button>

        <button
          className={`trend-pen-card ${showSpeed ? "active" : "muted"}`}
          onClick={() => setShowSpeed((v) => !v)}
        >
          <span className="pen-swatch" style={{ background: "var(--accent)" }} />
          <div className="pen-info">
            <div className="pen-title mono">CONV.SPEED_HZ (R-Axis)</div>
            <div className="pen-stats mono">
              <span>
                {hoveredSample ? "CUR" : "NOW"}:{" "}
                <strong>
                  {hoveredSample
                    ? (hoveredSample.values["CONV.SPEED_HZ"] ?? 0).toFixed(1)
                    : speedStats.cur}{" "}
                  Hz
                </strong>
              </span>
              <span>MIN: {speedStats.min}</span>
              <span>MAX: {speedStats.max}</span>
            </div>
          </div>
        </button>

        {extraTag && extraStats && (
          <div className="trend-pen-card active">
            <span className="pen-swatch" style={{ background: "#2e9e5b" }} />
            <div className="pen-info">
              <div className="pen-title mono">{extraTag.id} (Auto)</div>
              <div className="pen-stats mono">
                <span>
                  {hoveredSample ? "CUR" : "NOW"}:{" "}
                  <strong>
                    {hoveredSample
                      ? String(hoveredSample.values[extraTag.id] ?? "-")
                      : extraStats.cur}{" "}
                    {extraTag.unit}
                  </strong>
                </span>
                <span>MIN: {extraStats.min}</span>
                <span>MAX: {extraStats.max}</span>
              </div>
            </div>
          </div>
        )}

        <div className="trend-cursor-box mono">
          <div style={{ fontSize: 10, color: "var(--text-muted)" }}>
            {hoveredSample ? "CURSOR TIME" : paused ? "TRACE FROZEN" : "SCANNING LIVE"}
          </div>
          <div style={{ fontSize: 12, fontWeight: 700 }}>
            {hoveredSample ? hoveredSample.time : visible[visible.length - 1]?.time ?? "--:--:--"}
          </div>
        </div>
      </div>

      {/* Main SVG Oscilloscope Canvas */}
      <div className="trend-canvas-wrap" ref={wrapRef}>
        <svg
          width={size.width}
          height={size.height}
          className="trend-svg"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Plot Background */}
          <rect
            x={pad.left}
            y={pad.top}
            width={plotW}
            height={plotH}
            fill="var(--bg-surface)"
            stroke="var(--border)"
            strokeWidth="1"
          />

          {/* Horizontal Grid + Left (°C) & Right (Hz) Axis Labels */}
          {hSteps.map((step) => {
            const frac = step / 6;
            const y = pad.top + plotH - frac * plotH;
            const tempLbl = step * 15;
            const speedLbl = step * 10;
            return (
              <g key={step}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={pad.left + plotW}
                  y2={y}
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                />
                <text
                  x={pad.left - 7}
                  y={y + 3}
                  textAnchor="end"
                  className="trend-axis-text mono"
                >
                  {tempLbl}°C
                </text>
                <text
                  x={pad.left + plotW + 7}
                  y={y + 3}
                  textAnchor="start"
                  className="trend-axis-text mono"
                >
                  {speedLbl}Hz
                </text>
              </g>
            );
          })}

          {/* Vertical Grid + Time Axis Labels */}
          {vSteps.map((frac, i) => {
            const x = pad.left + frac * plotW;
            const sampleIdx =
              visible.length > 1
                ? Math.round(frac * (visible.length - 1))
                : 0;
            const lbl = visible[sampleIdx]?.time ?? "";
            return (
              <g key={i}>
                <line
                  x1={x}
                  y1={pad.top}
                  x2={x}
                  y2={pad.top + plotH}
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                />
                {lbl && (
                  <text
                    x={x}
                    y={pad.top + plotH + 16}
                    textAnchor={i === 0 ? "start" : i === vSteps.length - 1 ? "end" : "middle"}
                    className="trend-axis-text mono"
                  >
                    {lbl}
                  </text>
                )}
              </g>
            );
          })}

          {/* 75°C Overheat Alarm Threshold Line */}
          {showTemp && (
            <g>
              <line
                x1={pad.left}
                y1={alarmLineY}
                x2={pad.left + plotW}
                y2={alarmLineY}
                stroke="var(--status-alm)"
                strokeWidth="1.2"
                strokeDasharray="5 3"
              />
              <text
                x={pad.left + 6}
                y={alarmLineY - 4}
                fill="var(--status-alm)"
                fontSize="10"
                fontWeight="700"
                className="mono"
              >
                ALARM LIMIT 75.0 °C
              </text>
            </g>
          )}

          {/* Signal Traces */}
          {speedPath && (
            <path
              d={speedPath}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
          )}
          {tempPath && (
            <path
              d={tempPath}
              fill="none"
              stroke="#d9534f"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          )}
          {extraPath && (
            <path
              d={extraPath}
              fill="none"
              stroke="#2e9e5b"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          )}

          {/* Crosshair Hairline & Marker Dots */}
          {hoveredSample && (
            <g>
              <line
                x1={hoverX}
                y1={pad.top}
                x2={hoverX}
                y2={pad.top + plotH}
                stroke="var(--text-muted)"
                strokeWidth="1"
                strokeDasharray="3 2"
              />
              {showTemp && typeof hoveredSample.values["MOTOR.TEMP_C"] === "number" && (
                <circle
                  cx={hoverX}
                  cy={yTemp(hoveredSample.values["MOTOR.TEMP_C"])}
                  r="3.5"
                  fill="#d9534f"
                  stroke="var(--bg-surface)"
                  strokeWidth="1.5"
                />
              )}
              {showSpeed && typeof hoveredSample.values["CONV.SPEED_HZ"] === "number" && (
                <circle
                  cx={hoverX}
                  cy={ySpeed(hoveredSample.values["CONV.SPEED_HZ"])}
                  r="3.5"
                  fill="var(--accent)"
                  stroke="var(--bg-surface)"
                  strokeWidth="1.5"
                />
              )}
              {extraTag && typeof hoveredSample.values[extraTag.id] === "number" && (
                <circle
                  cx={hoverX}
                  cy={yExtra(hoveredSample.values[extraTag.id])}
                  r="3.5"
                  fill="#2e9e5b"
                  stroke="var(--bg-surface)"
                  strokeWidth="1.5"
                />
              )}
            </g>
          )}

          {/* Waiting Placeholder */}
          {visible.length < 2 && (
            <text
              x={pad.left + plotW / 2}
              y={pad.top + plotH / 2}
              textAnchor="middle"
              fill="var(--text-muted)"
              fontSize="12"
              className="mono"
            >
              Collecting live telemetry samples (500ms)...
            </text>
          )}
        </svg>
      </div>
    </div>
  );
}
