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
  id: number;
  time: string;
  level: "info" | "ok" | "cmd" | "alm";
  message: string;
}

interface AlarmRecord {
  id: number;
  tagId: string;
  message: string;
  raisedAt: string;
  clearedAt: string | null;
  active: boolean;
  acknowledged: boolean;
}

type ThemeMode = "light" | "dark";
type AccentMode = "steel" | "orange";
type DragTarget = "left" | "right" | "console" | null;

const API_BASE = "http://127.0.0.1:8000";
const WS_URL = "ws://127.0.0.1:8000/ws/tags";

function clockNow(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

/* Crisp 1px Engineering SVG Icons (Zero Emojis) */
function IconPlay() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
      <path d="M4 2.8v10.4L13 8 4 2.8z" />
    </svg>
  );
}

function IconStop() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <rect x="3" y="3" width="10" height="10" rx="1" />
    </svg>
  );
}

function IconPlug() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M6 2v4M10 2v4M4 6h8v2a4 4 0 0 1-8 0V6zM8 12v2.5" />
    </svg>
  );
}

function IconAlert() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 2.2 14.2 13H1.8L8 2.2zM8 6.2v3.3M8 11.4v.4" />
    </svg>
  );
}

function IconSun() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3" />
    </svg>
  );
}

function IconMoon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M13 9.8A5.4 5.4 0 0 1 6.2 3a5.5 5.5 0 1 0 6.8 6.8z" />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M1.8 3.5h4.3l1.4 1.5h6.7v7.8H1.8V3.5z" />
    </svg>
  );
}

function IconTable() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M2 6h12M6.2 6v7.5" />
    </svg>
  );
}

function IconCpu() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="4" y="4" width="8" height="8" rx="1" />
      <path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2" />
    </svg>
  );
}

function IconCube() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5L8 1.8zM2.5 5 8 8.2 13.5 5M8 8.2v6" />
    </svg>
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("ma-theme");
    return saved === "dark" ? "dark" : "light";
  });
  const [accent, setAccent] = useState<AccentMode>(() => {
    const saved = localStorage.getItem("ma-accent");
    return saved === "orange" ? "orange" : "steel";
  });

  const [onlineEnabled, setOnlineEnabled] = useState(true);
  const [connected, setConnected] = useState(false);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [selectedTagId, setSelectedTagId] = useState<string>("CONV.SPEED_HZ");
  const [activeTab, setActiveTab] = useState<"watch" | "alarms">("watch");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string>("--:--:--");
  const [speedInput, setSpeedInput] = useState<string>("35");

  const [alarms, setAlarms] = useState<AlarmRecord[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 1,
      time: clockNow(),
      level: "info",
      message: "MA Machine Studio v0.2.0 initialized. Project workspace: Line01_Sim.ma",
    },
  ]);

  /* Resizable Pane Dimensions */
  const [leftWidth, setLeftWidth] = useState(220);
  const [rightWidth, setRightWidth] = useState(288);
  const [consoleHeight, setConsoleHeight] = useState(140);
  const [dragging, setDragging] = useState<DragTarget>(null);

  const prevOverheatRef = useRef(false);
  const initSpeedRef = useRef(false);
  const idCounterRef = useRef(2);

  const pushLog = (level: LogEntry["level"], message: string) => {
    const nextId = idCounterRef.current++;
    setLogs((prev) => [{ id: nextId, time: clockNow(), level, message }, ...prev].slice(0, 100));
  };

  /* Apply Theme & Accent to Root DOM */
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ma-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", accent);
    localStorage.setItem("ma-accent", accent);
  }, [accent]);

  /* Close dropdown menus on outside click */
  useEffect(() => {
    const close = () => setOpenMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  /* Pane Drag Resizing */
  useEffect(() => {
    if (!dragging) return;

    const onMouseMove = (e: MouseEvent) => {
      if (dragging === "left") {
        setLeftWidth(Math.max(160, Math.min(360, e.clientX)));
      } else if (dragging === "right") {
        setRightWidth(Math.max(240, Math.min(420, window.innerWidth - e.clientX)));
      } else if (dragging === "console") {
        const nextH = window.innerHeight - 22 - e.clientY;
        setConsoleHeight(Math.max(70, Math.min(340, nextH)));
      }
    };

    const onMouseUp = () => setDragging(null);

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [dragging]);

  /* WebSocket Live Connection */
  useEffect(() => {
    if (!onlineEnabled) {
      setConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let timer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(WS_URL);

      ws.onopen = () => {
        setConnected(true);
        pushLog("ok", "Online monitor established: ws://127.0.0.1:8000/ws/tags (500ms)");
      };

      ws.onmessage = (event) => {
        try {
          const data: SnapshotPayload = JSON.parse(event.data);
          setTags(data.tags);
          setLastSync(clockNow());

          const speedTag = data.tags.find((t) => t.id === "CONV.SPEED_HZ");
          if (speedTag && !initSpeedRef.current && speedTag.value !== null) {
            setSpeedInput(String(speedTag.value));
            initSpeedRef.current = true;
          }

          const overheatTag = data.tags.find((t) => t.id === "ALM.OVERHEAT");
          const tempTag = data.tags.find((t) => t.id === "MOTOR.TEMP_C");
          const isOverheat = Boolean(overheatTag?.value);

          if (isOverheat && !prevOverheatRef.current) {
            const tempVal = Number(tempTag?.value ?? 0).toFixed(2);
            pushLog("alm", `ALARM RAISED [ALM.OVERHEAT]: Motor temperature ${tempVal} °C >= 75.0 °C`);
            const nextAlarmId = idCounterRef.current++;
            setAlarms((prev) => [
              {
                id: nextAlarmId,
                tagId: "ALM.OVERHEAT",
                message: `Motor temperature exceeded 75.0 °C (${tempVal} °C)`,
                raisedAt: clockNow(),
                clearedAt: null,
                active: true,
                acknowledged: false,
              },
              ...prev,
            ]);
          } else if (!isOverheat && prevOverheatRef.current) {
            pushLog("ok", "ALARM CLEARED [ALM.OVERHEAT]: Motor temperature returned to safe range.");
            setAlarms((prev) =>
              prev.map((a) =>
                a.tagId === "ALM.OVERHEAT" && a.active
                  ? { ...a, active: false, clearedAt: clockNow() }
                  : a
              )
            );
          }

          prevOverheatRef.current = isOverheat;
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          pushLog("alm", "Connection lost with MA Core Engine. Retrying in 2s...");
          timer = window.setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => ws?.close();
    };

    connect();

    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      ws?.close();
    };
  }, [onlineEnabled]);

  const writeTag = async (tagId: string, value: boolean | number | string) => {
    try {
      const res = await fetch(`${API_BASE}/api/tags/${encodeURIComponent(tagId)}/write`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      const json = await res.json();
      if (!res.ok) {
        pushLog("alm", `WRITE REJECTED [${tagId}]: ${json.detail ?? res.statusText}`);
        return;
      }
      pushLog("cmd", `WRITE [${tagId}] = ${String(value)}`);
    } catch {
      pushLog("alm", `WRITE ERROR [${tagId}]: Core Engine unreachable.`);
    }
  };

  const toggleOnline = () => {
    setOnlineEnabled((prev) => {
      const next = !prev;
      pushLog("info", next ? "Switched to ONLINE monitor mode." : "Switched to OFFLINE mode.");
      return next;
    });
  };

  const ackAlarm = (id: number) => {
    setAlarms((prev) => prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)));
    pushLog("info", `Alarm #${id} acknowledged by operator.`);
  };

  const ackAllAlarms = () => {
    setAlarms((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
    pushLog("info", "All alarms acknowledged.");
  };

  const getTag = (id: string) => tags.find((t) => t.id === id);

  const isRunning = Boolean(getTag("SYS.RUN_CMD")?.value);
  const currentSpeed = Number(getTag("CONV.SPEED_HZ")?.value ?? 0);
  const motorTemp = Number(getTag("MOTOR.TEMP_C")?.value ?? 0);
  const okCount = Number(getTag("QC.OK_COUNT")?.value ?? 0);
  const ngCount = Number(getTag("QC.NG_COUNT")?.value ?? 0);
  const isOverheat = Boolean(getTag("ALM.OVERHEAT")?.value);
  const selectedTag = getTag(selectedTagId) ?? tags[0] ?? null;

  const totalCount = okCount + ngCount;
  const yieldPct = totalCount > 0 ? ((okCount / totalCount) * 100).toFixed(1) : "100.0";
  const tempPercent = Math.min(100, Math.max(0, (motorTemp / 90) * 100));
  const limitTickPercent = (75 / 90) * 100;
  const tempColor =
    motorTemp >= 75
      ? "var(--status-alm)"
      : motorTemp >= 60
      ? "var(--status-warn)"
      : "var(--status-run)";

  const unackedCount = alarms.filter((a) => !a.acknowledged || a.active).length;

  return (
    <div className="ide-shell">
      {/* 1. Native Desktop Menu Bar */}
      <nav className="menubar" onClick={(e) => e.stopPropagation()}>
        <div className="menu-left">
          <div className="app-mark">
            <span className="app-mark-box">MA</span>
            <span>MA MACHINE STUDIO</span>
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "file" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "file" ? null : "file")}
            >
              File
            </button>
            {openMenu === "file" && (
              <div className="menu-dropdown">
                <button className="menu-item" disabled>
                  <span>New Project (.ma)</span>
                  <span className="menu-shortcut">Ctrl+N</span>
                </button>
                <button className="menu-item" disabled>
                  <span>Open Project...</span>
                  <span className="menu-shortcut">Ctrl+O</span>
                </button>
                <button className="menu-item" disabled>
                  <span>Save Project</span>
                  <span className="menu-shortcut">Ctrl+S</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    setLogs([]);
                    setOpenMenu(null);
                  }}
                >
                  <span>Clear Output Console</span>
                </button>
              </div>
            )}
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "view" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "view" ? null : "view")}
            >
              View
            </button>
            {openMenu === "view" && (
              <div className="menu-dropdown">
                <button
                  className="menu-item"
                  onClick={() => {
                    setActiveTab("watch");
                    setOpenMenu(null);
                  }}
                >
                  <span>Watch Table</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    setActiveTab("alarms");
                    setOpenMenu(null);
                  }}
                >
                  <span>Alarm Summary</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    setTheme("light");
                    setOpenMenu(null);
                  }}
                >
                  <span>Theme: Classic Light {theme === "light" ? "(Active)" : ""}</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    setTheme("dark");
                    setOpenMenu(null);
                  }}
                >
                  <span>Theme: Graphite Dark {theme === "dark" ? "(Active)" : ""}</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    setAccent("steel");
                    setOpenMenu(null);
                  }}
                >
                  <span>Accent: Steel Blue {accent === "steel" ? "(Active)" : ""}</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    setAccent("orange");
                    setOpenMenu(null);
                  }}
                >
                  <span>Accent: Industrial Orange {accent === "orange" ? "(Active)" : ""}</span>
                </button>
              </div>
            )}
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "online" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "online" ? null : "online")}
            >
              Online
            </button>
            {openMenu === "online" && (
              <div className="menu-dropdown">
                <button
                  className="menu-item"
                  onClick={() => {
                    toggleOnline();
                    setOpenMenu(null);
                  }}
                >
                  <span>{onlineEnabled ? "Disconnect Core Engine" : "Connect Core Engine"}</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    writeTag("SYS.RUN_CMD", true);
                    setOpenMenu(null);
                  }}
                >
                  <span>Start Machine (SYS.RUN_CMD = 1)</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    writeTag("SYS.RUN_CMD", false);
                    setOpenMenu(null);
                  }}
                >
                  <span>Stop Machine (SYS.RUN_CMD = 0)</span>
                </button>
              </div>
            )}
          </div>

          <button className="menu-trigger" disabled style={{ opacity: 0.55 }}>
            Tools
          </button>
          <button className="menu-trigger" disabled style={{ opacity: 0.55 }}>
            Help
          </button>
        </div>

        <div className="menu-right mono">Line01_Sim.ma — v0.2.0</div>
      </nav>

      {/* 2. Compact Engineering Toolbar */}
      <div className="toolbar">
        <div className="toolbar-group">
          <button
            className={`tb-btn ${connected ? "active-online" : "active-offline"}`}
            onClick={toggleOnline}
            title="Toggle connection to MA Core Engine"
          >
            <IconPlug />
            <span>{connected ? "Online" : onlineEnabled ? "Reconnecting" : "Offline"}</span>
          </button>

          <div className="tb-sep" />

          <button
            className={`tb-btn ${isRunning ? "active-run" : ""}`}
            onClick={() => writeTag("SYS.RUN_CMD", true)}
          >
            <IconPlay />
            <span>RUN</span>
          </button>

          <button
            className={`tb-btn ${!isRunning ? "active-stop" : ""}`}
            onClick={() => writeTag("SYS.RUN_CMD", false)}
          >
            <IconStop />
            <span>STOP</span>
          </button>

          <div className="tb-sep" />

          <button
            className={`tb-alarm-pill ${isOverheat || unackedCount > 0 ? "has-alarm" : ""}`}
            onClick={() => setActiveTab("alarms")}
          >
            <IconAlert />
            <span className="num">ALARMS: {unackedCount}</span>
          </button>
        </div>

        <div className="toolbar-group">
          <button
            className="tb-btn"
            onClick={() => setAccent(accent === "steel" ? "orange" : "steel")}
            title="Switch signature accent color"
          >
            <span
              className="swatch-dot"
              style={{ background: accent === "steel" ? "#1d5b9b" : "#c95d16" }}
            />
            <span>{accent === "steel" ? "Steel" : "Orange"}</span>
          </button>

          <button
            className="tb-btn"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            title="Switch Light / Dark mode"
          >
            {theme === "light" ? <IconMoon /> : <IconSun />}
            <span>{theme === "light" ? "Dark" : "Light"}</span>
          </button>
        </div>
      </div>

      {/* 3. Main 3-Pane Resizable Workspace */}
      <div className="workspace-row">
        {/* Left: Project Tree */}
        <aside className="pane" style={{ width: leftWidth }}>
          <div className="pane-titlebar">
            <span>Project Navigation</span>
          </div>
          <div className="pane-scroll">
            <div className="tree-root">
              <div className="tree-section">
                <div className="tree-folder">
                  <IconFolder />
                  <span>Line01_Sim.ma</span>
                </div>
                <div
                  className={`tree-node ${activeTab === "watch" ? "active" : ""}`}
                  onClick={() => setActiveTab("watch")}
                >
                  <span className="tree-node-left">
                    <IconTable />
                    <span>Watch Table 1</span>
                  </span>
                  <span className="tree-meta mono">{tags.length}</span>
                </div>
                <div
                  className={`tree-node ${activeTab === "alarms" ? "active" : ""}`}
                  onClick={() => setActiveTab("alarms")}
                >
                  <span className="tree-node-left">
                    <IconAlert />
                    <span>Alarm Summary</span>
                  </span>
                  <span className={`tree-meta mono ${unackedCount > 0 ? "alm" : ""}`}>
                    {unackedCount}
                  </span>
                </div>
                <div className="tree-node disabled">
                  <span className="tree-node-left">
                    <IconCube />
                    <span>3D Machine Studio</span>
                  </span>
                  <span className="tree-meta">P3</span>
                </div>
              </div>

              <div className="tree-section">
                <div className="tree-folder">
                  <IconCpu />
                  <span>I/O Drivers</span>
                </div>
                <div className="tree-node">
                  <span className="tree-node-left">
                    <span>SimulatorDriver</span>
                  </span>
                  <span className={`tree-meta mono ${connected ? "run" : ""}`}>
                    {connected ? "RUN" : "OFF"}
                  </span>
                </div>
                <div className="tree-node disabled">
                  <span>Mitsubishi MC (FX5U)</span>
                  <span className="tree-meta">Idle</span>
                </div>
                <div className="tree-node disabled">
                  <span>OPC UA Client</span>
                  <span className="tree-meta">Idle</span>
                </div>
                <div className="tree-node disabled">
                  <span>AI Vision Camera</span>
                  <span className="tree-meta">Idle</span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <div
          className={`resizer-v ${dragging === "left" ? "dragging" : ""}`}
          onMouseDown={() => setDragging("left")}
        />

        {/* Center: Tabbed Engineering Document Area */}
        <section className="pane pane-center">
          <div className="tabbar">
            <button
              className={`tab-btn ${activeTab === "watch" ? "active" : ""}`}
              onClick={() => setActiveTab("watch")}
            >
              <IconTable />
              <span>Watch Table 1</span>
              <span className="tab-badge mono">{tags.length}</span>
            </button>
            <button
              className={`tab-btn ${activeTab === "alarms" ? "active" : ""}`}
              onClick={() => setActiveTab("alarms")}
            >
              <IconAlert />
              <span>Alarm Summary</span>
              <span className={`tab-badge mono ${unackedCount > 0 ? "alm" : ""}`}>
                {unackedCount}
              </span>
            </button>
          </div>

          {isOverheat && (
            <div className="alarm-strip">
              <span className="mono">
                ACTIVE ALARM: ALM.OVERHEAT — Motor temperature {motorTemp.toFixed(2)} °C (Limit 75.0 °C)
              </span>
              <button
                className="eng-btn stop-active sm"
                onClick={() => writeTag("SYS.RUN_CMD", false)}
              >
                <IconStop />
                <span>E-STOP</span>
              </button>
            </div>
          )}

          <div className="pane-scroll">
            {activeTab === "watch" ? (
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>Tag ID</th>
                    <th>Description</th>
                    <th>Address</th>
                    <th>Type</th>
                    <th>Value</th>
                    <th>Unit</th>
                    <th>Quality</th>
                    <th>Access</th>
                  </tr>
                </thead>
                <tbody>
                  {tags.map((tag) => {
                    const isBool = tag.data_type === "BOOL";
                    const isAlarmTag = tag.id.startsWith("ALM.");
                    const isSel = selectedTag?.id === tag.id;
                    return (
                      <tr
                        key={tag.id}
                        className={isSel ? "selected" : ""}
                        onClick={() => setSelectedTagId(tag.id)}
                      >
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {tag.id}
                        </td>
                        <td style={{ color: "var(--text-secondary)" }}>{tag.name}</td>
                        <td className="mono" style={{ color: "var(--text-muted)" }}>
                          {tag.address}
                        </td>
                        <td className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                          {tag.data_type}
                        </td>
                        <td className="mono">
                          {isBool ? (
                            <span
                              className={`state-chip ${
                                tag.value
                                  ? isAlarmTag
                                    ? "state-alm"
                                    : "state-on"
                                  : "state-off"
                              }`}
                            >
                              <span className="led" />
                              {tag.value ? (isAlarmTag ? "ALARM" : "ON (1)") : "OFF (0)"}
                            </span>
                          ) : (
                            <strong>
                              {typeof tag.value === "number" && tag.data_type === "FLOAT"
                                ? tag.value.toFixed(2)
                                : String(tag.value)}
                            </strong>
                          )}
                        </td>
                        <td className="mono" style={{ color: "var(--text-muted)" }}>
                          {tag.unit || "-"}
                        </td>
                        <td className={tag.quality === "GOOD" ? "qual-good" : "qual-bad"}>
                          {tag.quality}
                        </td>
                        <td
                          className="mono"
                          style={{
                            color: tag.writable ? "var(--status-warn)" : "var(--text-muted)",
                            fontWeight: tag.writable ? 700 : 400,
                          }}
                        >
                          {tag.writable ? "R/W" : "R"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div>
                <div
                  style={{
                    padding: "6px 10px",
                    borderBottom: "1px solid var(--border-subtle)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    background: "var(--bg-panel)",
                  }}
                >
                  <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
                    Session Alarm History ({alarms.length})
                  </span>
                  <button className="eng-btn sm" onClick={ackAllAlarms} disabled={alarms.length === 0}>
                    Acknowledge All
                  </button>
                </div>
                <table className="grid-table">
                  <thead>
                    <tr>
                      <th>State</th>
                      <th>Tag ID</th>
                      <th>Message</th>
                      <th>Raised</th>
                      <th>Cleared</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alarms.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}>
                          No alarms recorded in this session.
                        </td>
                      </tr>
                    ) : (
                      alarms.map((alm) => (
                        <tr key={alm.id}>
                          <td>
                            <span
                              className={`state-chip ${
                                alm.active ? "state-alm" : alm.acknowledged ? "state-off" : "state-on"
                              }`}
                            >
                              <span className="led" />
                              {alm.active ? "ACTIVE" : alm.acknowledged ? "ACKED" : "CLEARED"}
                            </span>
                          </td>
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {alm.tagId}
                          </td>
                          <td>{alm.message}</td>
                          <td className="mono">{alm.raisedAt}</td>
                          <td className="mono">{alm.clearedAt ?? "-"}</td>
                          <td>
                            <button
                              className="eng-btn sm"
                              disabled={alm.acknowledged}
                              onClick={() => ackAlarm(alm.id)}
                            >
                              {alm.acknowledged ? "Acked" : "ACK"}
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        <div
          className={`resizer-v ${dragging === "right" ? "dragging" : ""}`}
          onMouseDown={() => setDragging("right")}
        />

        {/* Right: Machine Control & Tag Inspector */}
        <aside className="pane" style={{ width: rightWidth }}>
          <div className="pane-titlebar">
            <span>Control &amp; Inspector</span>
          </div>
          <div className="pane-scroll">
            <div className="inspector-body">
              {/* Operation Control */}
              <div className="group-box">
                <div className="group-head">
                  <span>Machine Operation</span>
                  <span className="mono">SYS.RUN_CMD</span>
                </div>
                <div className="group-content">
                  <div className="btn-pair">
                    <button
                      className={`eng-btn ${isRunning ? "run-active" : ""}`}
                      onClick={() => writeTag("SYS.RUN_CMD", true)}
                    >
                      <IconPlay />
                      <span>START</span>
                    </button>
                    <button
                      className={`eng-btn ${!isRunning ? "stop-active" : ""}`}
                      onClick={() => writeTag("SYS.RUN_CMD", false)}
                    >
                      <IconStop />
                      <span>STOP</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Inverter Setpoint */}
              <div className="group-box">
                <div className="group-head">
                  <span>Conveyor Inverter</span>
                  <span className="mono">CONV.SPEED_HZ</span>
                </div>
                <div className="group-content">
                  <div className="readout-row">
                    <span style={{ color: "var(--text-muted)", fontSize: 11 }}>Output Frequency</span>
                    <div className="mono">
                      <span className="readout-val">{currentSpeed.toFixed(1)}</span>
                      <span className="readout-unit">Hz</span>
                    </div>
                  </div>
                  <input
                    className="eng-slider"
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
                  <div className="input-row">
                    <input
                      className="eng-input mono"
                      type="number"
                      min={0}
                      max={60}
                      value={speedInput}
                      onChange={(e) => setSpeedInput(e.target.value)}
                    />
                    <button
                      className="eng-btn primary"
                      onClick={() => writeTag("CONV.SPEED_HZ", Number(speedInput))}
                    >
                      Write
                    </button>
                  </div>
                </div>
              </div>

              {/* Thermal Telemetry */}
              <div className="group-box">
                <div className="group-head">
                  <span>Motor Thermal</span>
                  <span className="mono">LIMIT 75.0 °C</span>
                </div>
                <div className="group-content">
                  <div className="readout-row">
                    <span style={{ color: "var(--text-muted)", fontSize: 11 }}>Winding Temp</span>
                    <div className="mono">
                      <span className="readout-val" style={{ color: tempColor }}>
                        {motorTemp.toFixed(2)}
                      </span>
                      <span className="readout-unit">°C</span>
                    </div>
                  </div>
                  <div className="meter-track">
                    <div
                      className="meter-fill"
                      style={{ width: `${tempPercent}%`, background: tempColor }}
                    />
                    <div
                      className="meter-limit-tick"
                      style={{ left: `${limitTickPercent}%` }}
                      title="Alarm Limit: 75.0 °C"
                    />
                  </div>
                  <div className="meter-scale mono">
                    <span>0°C</span>
                    <span>45°C</span>
                    <span style={{ color: "var(--status-alm)" }}>75°C</span>
                    <span>90°C</span>
                  </div>
                </div>
              </div>

              {/* Vision QC Counter */}
              <div className="group-box">
                <div className="group-head">
                  <span>Vision QC Counter</span>
                  <span className="mono">TOTAL {totalCount}</span>
                </div>
                <div className="group-content">
                  <div className="qc-matrix">
                    <div className="qc-cell">
                      <div className="qc-val mono" style={{ color: "var(--status-run)" }}>
                        {okCount}
                      </div>
                      <div className="qc-lbl">OK</div>
                    </div>
                    <div className="qc-cell">
                      <div className="qc-val mono" style={{ color: "var(--status-alm)" }}>
                        {ngCount}
                      </div>
                      <div className="qc-lbl">NG</div>
                    </div>
                    <div className="qc-cell">
                      <div className="qc-val mono" style={{ color: "var(--accent)" }}>
                        {yieldPct}%
                      </div>
                      <div className="qc-lbl">YIELD</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Selected Tag Inspector */}
              {selectedTag && (
                <div className="group-box">
                  <div className="group-head">
                    <span>Tag Properties</span>
                    <span className="mono">{selectedTag.driver}</span>
                  </div>
                  <div className="group-content">
                    <div className="prop-list">
                      <span className="prop-key">Tag ID</span>
                      <span className="prop-val mono">{selectedTag.id}</span>
                      <span className="prop-key">Address</span>
                      <span className="prop-val mono">{selectedTag.address}</span>
                      <span className="prop-key">Data Type</span>
                      <span className="prop-val mono">{selectedTag.data_type}</span>
                      <span className="prop-key">Access</span>
                      <span className="prop-val mono">
                        {selectedTag.writable ? "Read / Write" : "Read Only"}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Horizontal Resizer */}
      <div
        className={`resizer-h ${dragging === "console" ? "dragging" : ""}`}
        onMouseDown={() => setDragging("console")}
      />

      {/* 4. Bottom Output Console */}
      <section className="console-pane" style={{ height: consoleHeight }}>
        <div className="pane-titlebar">
          <span>Output Console</span>
          <button className="eng-btn sm" onClick={() => setLogs([])}>
            Clear
          </button>
        </div>
        <div className="console-scroll mono">
          {logs.map((entry) => (
            <div key={entry.id} className="log-row">
              <span className="log-ts">[{entry.time}]</span>
              <span className={`log-tag-${entry.level}`}>
                [{entry.level.toUpperCase().padEnd(4, " ")}]
              </span>
              <span>{entry.message}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Native Status Bar */}
      <footer className={`statusbar mono ${connected ? "" : "offline"}`}>
        <div className="sb-group">
          <span className="sb-item">
            {connected ? "CORE: ONLINE (127.0.0.1:8000)" : "CORE: OFFLINE"}
          </span>
          <span className="sb-item">DRIVER: SimulatorDriver</span>
          <span className="sb-item">TAGS: {tags.length}</span>
        </div>
        <div className="sb-group">
          <span className="sb-item">SCAN: 500 ms</span>
          <span className="sb-item">LAST SYNC: {lastSync}</span>
          <span className="sb-item">{theme.toUpperCase()} / {accent.toUpperCase()}</span>
        </div>
      </footer>
    </div>
  );
}
