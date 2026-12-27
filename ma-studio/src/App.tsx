import { useEffect, useRef, useState } from "react";

interface TagItem {
  id: string;
  name: string;
  driver: string;
  address: string;
  data_type: "BOOL" | "INT" | "FLOAT" | "STRING";
  unit: string;
  value: boolean | number | string | null;
  quality: "GOOD" | "BAD" | "UNCERTAIN";
  writable: boolean;
  timestamp: string;
}

interface SnapshotPayload {
  timestamp: string;
  count: number;
  tags: TagItem[];
}

interface LogEntry {
  time: string;
  level: "info" | "ok" | "alarm";
  message: string;
}

const API_BASE = "http://127.0.0.1:8000";
const WS_URL = "ws://127.0.0.1:8000/ws/tags";

function nowClock(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

export default function App() {
  const [connected, setConnected] = useState(false);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [lastSync, setLastSync] = useState<string>("--:--:--");
  const [speedInput, setSpeedInput] = useState<string>("35");
  const [logs, setLogs] = useState<LogEntry[]>([
    { time: nowClock(), level: "info", message: "MA Machine Studio v0.1 initialized. Connecting to Core Engine..." },
  ]);

  const prevOverheatRef = useRef<boolean>(false);
  const initializedSpeedRef = useRef<boolean>(false);

  const pushLog = (level: LogEntry["level"], message: string) => {
    setLogs((prev) => [{ time: nowClock(), level, message }, ...prev].slice(0, 60));
  };

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(WS_URL);

      ws.onopen = () => {
        setConnected(true);
        pushLog("ok", "Connected to MA Core Engine WebSocket (500ms scan cycle).");
      };

      ws.onmessage = (event) => {
        try {
          const data: SnapshotPayload = JSON.parse(event.data);
          setTags(data.tags);
          setLastSync(nowClock());

          const speedTag = data.tags.find((t) => t.id === "CONV.SPEED_HZ");
          if (speedTag && !initializedSpeedRef.current && speedTag.value !== null) {
            setSpeedInput(String(speedTag.value));
            initializedSpeedRef.current = true;
          }

          const overheatTag = data.tags.find((t) => t.id === "ALM.OVERHEAT");
          const isOverheat = Boolean(overheatTag?.value);
          if (isOverheat && !prevOverheatRef.current) {
            pushLog("alarm", "ALARM TRIGGERED: ALM.OVERHEAT (Motor temperature >= 75.0 °C)");
          } else if (!isOverheat && prevOverheatRef.current) {
            pushLog("ok", "ALARM CLEARED: ALM.OVERHEAT returned to normal.");
          }
          prevOverheatRef.current = isOverheat;
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          pushLog("alarm", "Disconnected from Core Engine. Reconnecting in 2s...");
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  const writeTag = async (tagId: string, value: boolean | number | string) => {
    try {
      const res = await fetch(`${API_BASE}/api/tags/${encodeURIComponent(tagId)}/write`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushLog("alarm", `WRITE FAILED [${tagId}]: ${json.detail ?? res.statusText}`);
        return;
      }
      pushLog("ok", `WRITE OK [${tagId}] -> ${String(value)}`);
    } catch {
      pushLog("alarm", `WRITE ERROR [${tagId}]: Cannot reach Core Engine.`);
    }
  };

  const getTag = (id: string) => tags.find((t) => t.id === id);

  const isRunning = Boolean(getTag("SYS.RUN_CMD")?.value);
  const currentSpeed = Number(getTag("CONV.SPEED_HZ")?.value ?? 0);
  const motorTemp = Number(getTag("MOTOR.TEMP_C")?.value ?? 0);
  const okCount = Number(getTag("QC.OK_COUNT")?.value ?? 0);
  const ngCount = Number(getTag("QC.NG_COUNT")?.value ?? 0);
  const isOverheat = Boolean(getTag("ALM.OVERHEAT")?.value);

  const totalCount = okCount + ngCount;
  const yieldPct = totalCount > 0 ? ((okCount / totalCount) * 100).toFixed(1) : "100.0";
  const tempPercent = Math.min(100, Math.max(0, (motorTemp / 90) * 100));
  const tempColor = motorTemp >= 75 ? "#ef4444" : motorTemp >= 60 ? "#f59e0b" : "#22c55e";

  return (
    <div className="studio-shell">
      {/* Top Bar */}
      <header className="topbar">
        <div className="brand">
          <span className="brand-badge">MA</span>
          <span>MA MACHINE STUDIO</span>
          <span className="mono" style={{ fontSize: 11, color: "#8b9bb4" }}>v0.1.0-alpha</span>
        </div>
        <div className="topbar-meta">
          <span className="mono">PROJECT: Line01_Sim.ma</span>
          <span className="mono">LAST SCAN: {lastSync}</span>
          <span className={`status-pill ${connected ? "online" : "offline"}`}>
            <span className="dot" />
            {connected ? "CORE ONLINE" : "CORE OFFLINE"}
          </span>
        </div>
      </header>

      {/* Main 3-Pane Engineering Layout */}
      <main className="workspace">
        {/* Left: Project Tree */}
        <aside className="pane">
          <div className="pane-header">Navigation</div>
          <div className="pane-body">
            <div className="tree-group">
              <div className="tree-title">Project Explorer</div>
              <div className="tree-item active">
                <span>Watch Table (Live)</span>
                <span className="mono" style={{ fontSize: 11 }}>{tags.length}</span>
              </div>
              <div className="tree-item">
                <span>HMI Canvas</span>
                <span style={{ fontSize: 10, color: "#64748b" }}>Soon</span>
              </div>
              <div className="tree-item">
                <span>Alarm Manager</span>
                <span style={{ fontSize: 10, color: isOverheat ? "#ef4444" : "#64748b" }}>
                  {isOverheat ? "1 ACT" : "0"}
                </span>
              </div>
              <div className="tree-item">
                <span>MySQL Data Logger</span>
                <span style={{ fontSize: 10, color: "#64748b" }}>Soon</span>
              </div>
            </div>

            <div className="tree-group">
              <div className="tree-title">I/O Drivers</div>
              <div className="tree-item">
                <span>SimulatorDriver</span>
                <span className="tree-tag">{connected ? "RUN" : "OFF"}</span>
              </div>
              <div className="tree-item" style={{ color: "#64748b" }}>
                <span>Mitsubishi MC (FX5U)</span>
                <span style={{ fontSize: 10 }}>Idle</span>
              </div>
              <div className="tree-item" style={{ color: "#64748b" }}>
                <span>OPC UA Client</span>
                <span style={{ fontSize: 10 }}>Idle</span>
              </div>
              <div className="tree-item" style={{ color: "#64748b" }}>
                <span>AI Vision Camera</span>
                <span style={{ fontSize: 10 }}>Idle</span>
              </div>
            </div>
          </div>
        </aside>

        {/* Center: Watch Table */}
        <section className="pane">
          <div className="pane-header">
            <span>Device / Tag Watch Table</span>
            <span className="mono">SCAN: 500ms</span>
          </div>
          <div className="pane-body">
            {isOverheat && (
              <div className="alarm-banner">
                <span>⚠ ACTIVE ALARM: MOTOR OVERHEAT ({motorTemp.toFixed(2)} °C &gt;= 75.0 °C)</span>
                <button
                  className="btn btn-stop"
                  onClick={() => writeTag("SYS.RUN_CMD", false)}
                >
                  E-STOP MACHINE
                </button>
              </div>
            )}

            <table className="watch-table">
              <thead>
                <tr>
                  <th>Tag ID</th>
                  <th>Address</th>
                  <th>Type</th>
                  <th>Current Value</th>
                  <th>Unit</th>
                  <th>Quality</th>
                  <th>Access</th>
                </tr>
              </thead>
              <tbody>
                {tags.map((tag) => {
                  const isBool = tag.data_type === "BOOL";
                  const isAlarmTag = tag.id.startsWith("ALM.");
                  return (
                    <tr key={tag.id}>
                      <td className="mono" style={{ fontWeight: 600 }}>{tag.id}</td>
                      <td className="mono" style={{ color: "#94a3b8" }}>{tag.address}</td>
                      <td className="mono" style={{ color: "#38bdf8" }}>{tag.data_type}</td>
                      <td className="mono">
                        {isBool ? (
                          <span
                            className={`val-badge ${
                              tag.value
                                ? isAlarmTag
                                  ? "val-alarm"
                                  : "val-on"
                                : "val-off"
                            }`}
                          >
                            {tag.value ? (isAlarmTag ? "ALARM" : "ON (1)") : "OFF (0)"}
                          </span>
                        ) : (
                          <strong>{String(tag.value)}</strong>
                        )}
                      </td>
                      <td className="mono" style={{ color: "#94a3b8" }}>{tag.unit || "-"}</td>
                      <td className="qual-good">{tag.quality}</td>
                      <td className="mono" style={{ color: tag.writable ? "#f59e0b" : "#64748b" }}>
                        {tag.writable ? "R/W" : "R"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Control & Telemetry Deck */}
        <aside className="pane">
          <div className="pane-header">Control &amp; Telemetry</div>
          <div className="pane-body">
            <div className="card">
              <div className="card-label">Machine Command (SYS.RUN_CMD)</div>
              <div className="btn-row">
                <button
                  className={`btn btn-run ${isRunning ? "selected" : ""}`}
                  onClick={() => writeTag("SYS.RUN_CMD", true)}
                >
                  ▶ START
                </button>
                <button
                  className={`btn btn-stop ${!isRunning ? "selected" : ""}`}
                  onClick={() => writeTag("SYS.RUN_CMD", false)}
                >
                  ■ STOP
                </button>
              </div>
            </div>

            <div className="card">
              <div className="card-label">Conveyor Speed (CONV.SPEED_HZ)</div>
              <div className="metric-big mono" style={{ color: "#38bdf8" }}>
                {currentSpeed.toFixed(1)} <span style={{ fontSize: 13 }}>Hz</span>
              </div>
              <input
                className="slider"
                type="range"
                min={0}
                max={60}
                step={1}
                value={Number(speedInput) || 0}
                onChange={(e) => {
                  setSpeedInput(e.target.value);
                  writeTag("CONV.SPEED_HZ", Number(e.target.value));
                }}
              />
              <div className="speed-controls">
                <input
                  className="num-input mono"
                  type="number"
                  min={0}
                  max={60}
                  value={speedInput}
                  onChange={(e) => setSpeedInput(e.target.value)}
                />
                <button
                  className="btn btn-write"
                  onClick={() => writeTag("CONV.SPEED_HZ", Number(speedInput))}
                >
                  WRITE
                </button>
              </div>
            </div>

            <div className="card">
              <div className="card-label">Motor Temperature (Limit: 75°C)</div>
              <div className="metric-big mono" style={{ color: tempColor }}>
                {motorTemp.toFixed(2)} <span style={{ fontSize: 13 }}>°C</span>
              </div>
              <div className="temp-bar-bg">
                <div
                  className="temp-bar-fill"
                  style={{ width: `${tempPercent}%`, background: tempColor }}
                />
              </div>
            </div>

            <div className="card">
              <div className="card-label">Vision QC Telemetry</div>
              <div className="qc-grid">
                <div className="qc-box">
                  <div className="qc-num mono" style={{ color: "#22c55e" }}>{okCount}</div>
                  <div className="qc-sub">OK (pcs)</div>
                </div>
                <div className="qc-box">
                  <div className="qc-num mono" style={{ color: "#ef4444" }}>{ngCount}</div>
                  <div className="qc-sub">NG (pcs)</div>
                </div>
                <div className="qc-box">
                  <div className="qc-num mono" style={{ color: "#38bdf8" }}>{yieldPct}%</div>
                  <div className="qc-sub">YIELD</div>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </main>

      {/* Bottom: Event / Output Console */}
      <footer className="console-pane">
        <div className="pane-header">
          <span>Output / Event Log</span>
          <button
            className="btn"
            style={{ padding: "2px 8px", fontSize: 11 }}
            onClick={() => setLogs([])}
          >
            Clear
          </button>
        </div>
        <div className="console-body mono">
          {logs.map((entry, idx) => (
            <div key={idx} className="log-line">
              <span className="log-time">[{entry.time}]</span>
              <span className={`log-${entry.level}`}>{entry.message}</span>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}
