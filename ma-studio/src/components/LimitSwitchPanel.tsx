import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type * as THREE from "three";
import type { SceneObjectItem } from "../studio3d/catalog";
import { onStudioEvent } from "../utils/studioBus";
import {
  buildXYPresetLimits,
  createStandardLimitTags,
  evaluateLimitSwitch,
  loadLimitConfigs,
  readObjectAxisValue,
  saveLimitConfigs,
  syncLimitMarkers3D,
  writeLimitTagValue,
  type ContactType,
  type LimitAxis,
  type LimitMode,
  type LimitRuntimeState,
  type LimitSwitchConfig,
  type LimitTagRef,
  type RefFrame,
} from "../studio3d/limitSwitchEngine";

type RuntimeStateMap = Map<string, LimitRuntimeState>;
type BoolStateMap = Map<string, boolean>;
type StringIdSet = Set<string>;
type HomingPlan = { startPos: [number, number, number]; targetPos: [number, number, number] };
type HomingPlanMap = Map<string, HomingPlan>;

interface LimitSwitchPanelProps {
  apiBase: string;
  projectName: string;
  lang?: "en" | "th";
  studioMode: "edit" | "simulate";
  simPlaying: boolean;
  objects: SceneObjectItem[];
  selectedId: string | null;
  tags: LimitTagRef[];
  getMeshMap: () => Map<string, THREE.Object3D>;
  sceneRef: { current: THREE.Scene | null };
  onUpdateObjects: (fn: (prev: SceneObjectItem[]) => SceneObjectItem[]) => void;
  onLog: (level: "info" | "ok" | "cmd" | "alm", message: string) => void;
}

export function LimitSwitchPanel({
  apiBase,
  projectName,
  lang = "en",
  studioMode,
  simPlaying,
  objects,
  selectedId,
  tags,
  getMeshMap,
  sceneRef,
  onUpdateObjects,
  onLog,
}: LimitSwitchPanelProps) {
  const t = (th: string, en: string) => (lang === "th" ? th : en);

  const [open, setOpen] = useState(false);
  const [showMarkers, setShowMarkers] = useState(true);
  const [configs, setConfigs] = useState<LimitSwitchConfig[]>(() => loadLimitConfigs(projectName));
  const [runtimeMap, setRuntimeMap] = useState<RuntimeStateMap>(() => new Map());
  const [homingBusy, setHomingBusy] = useState(false);
  const [tagMsg, setTagMsg] = useState<string | null>(null);

  const configsRef = useRef<LimitSwitchConfig[]>(configs);
  const objectsRef = useRef<SceneObjectItem[]>(objects);
  const prevRawRef = useRef<BoolStateMap>(new Map());
  const prevOutRef = useRef<BoolStateMap>(new Map());
  const hardStopLoggedRef = useRef<StringIdSet>(new Set());
  const homingRafRef = useRef<number | null>(null);

  useEffect(() => {
    configsRef.current = configs;
    saveLimitConfigs(projectName, configs);
  }, [configs, projectName]);

  useEffect(() => {
    objectsRef.current = objects;
  }, [objects]);

  useEffect(() => {
    setConfigs(loadLimitConfigs(projectName));
    prevRawRef.current.clear();
    prevOutRef.current.clear();
  }, [projectName]);

  useEffect(() => {
    return onStudioEvent("ma:toggle-limits", ({ open: force }) => {
      setOpen((prev) => (typeof force === "boolean" ? force : !prev));
    });
  }, []);

  useEffect(() => {
    return () => {
      if (homingRafRef.current) window.cancelAnimationFrame(homingRafRef.current);
      syncLimitMarkers3D(sceneRef.current, [], new Map(), [], new Map(), false);
    };
  }, [sceneRef]);

  useEffect(() => {
    const tick = () => {
      const list = configsRef.current;
      const objs = objectsRef.current;
      const mm = getMeshMap();
      const nextStates: RuntimeStateMap = new Map();

      for (const cfg of list) {
        const obj = objs.find((o) => o.id === cfg.objectId);
        const posInfo = readObjectAxisValue(obj, cfg.axis, cfg.refFrame, mm, objs);

        if (!cfg.enabled || !posInfo.found) {
          nextStates.set(cfg.id, {
            id: cfg.id,
            currentVal: posInfo.val,
            currentMm: Math.round(posInfo.val * (cfg.mmPerUnit || 1000)),
            rawHit: false,
            plcOutput: cfg.contactType === "NC",
            missingObj: !posInfo.found,
          });
          continue;
        }

        let evalVal = posInfo.val;
        if (studioMode === "simulate" && cfg.hardStop && obj) {
          const mesh = mm.get(obj.id);
          const violated =
            (cfg.mode === "min" && posInfo.val < cfg.triggerVal) ||
            (cfg.mode === "max" && posInfo.val > cfg.triggerVal);
          if (violated && mesh) {
            const delta = cfg.triggerVal - posInfo.val;
            mesh.position[cfg.axis] += delta;
            evalVal = cfg.triggerVal;
            if (!hardStopLoggedRef.current.has(cfg.id)) {
              hardStopLoggedRef.current.add(cfg.id);
              onLog("alm", `[LIMIT STOP] ${cfg.name} clamped ${obj.name} at ${cfg.axis.toUpperCase()}=${cfg.triggerVal.toFixed(3)}m`);
            }
          } else if (!violated) {
            hardStopLoggedRef.current.delete(cfg.id);
          }
        }

        const prevRaw = prevRawRef.current.get(cfg.id) ?? false;
        const { rawHit, plcOutput } = evaluateLimitSwitch(cfg, evalVal, prevRaw);
        prevRawRef.current.set(cfg.id, rawHit);

        nextStates.set(cfg.id, {
          id: cfg.id,
          currentVal: evalVal,
          currentMm: Math.round(evalVal * (cfg.mmPerUnit || 1000)),
          rawHit,
          plcOutput,
          missingObj: false,
        });

        const prevOut = prevOutRef.current.get(cfg.id);
        if (prevOut !== plcOutput) {
          prevOutRef.current.set(cfg.id, plcOutput);
          if (cfg.tagId) {
            void writeLimitTagValue(apiBase, cfg.tagId, plcOutput);
            if (prevOut !== undefined) {
              onLog(
                rawHit ? "cmd" : "info",
                `[LIMIT] ${cfg.name} (${cfg.contactType}): ${rawHit ? "TRIPPED" : "CLEAR"} -> ${cfg.tagId}=${plcOutput ? "1" : "0"}`
              );
            }
          }
        }
      }

      setRuntimeMap(nextStates);
      syncLimitMarkers3D(sceneRef.current, list, nextStates, objs, mm, showMarkers);
    };

    tick();
    const iv = window.setInterval(tick, 65);
    return () => window.clearInterval(iv);
  }, [apiBase, getMeshMap, onLog, sceneRef, showMarkers, studioMode, simPlaying]);

  const writableBoolTags = useMemo(() => {
    const bools = tags.filter((tg) => /bool/i.test(tg.data_type));
    return bools.length > 0 ? bools : tags;
  }, [tags]);

  const addLimit = () => {
    const targetObj = objects.find((o) => o.id === selectedId) || objects[0];
    const mm = getMeshMap();
    const ref: RefFrame = targetObj?.parentId ? "relative" : "world";
    const cur = targetObj ? readObjectAxisValue(targetObj, "x", ref, mm, objects).val : 0;
    const item: LimitSwitchConfig = {
      id: `lim_${Date.now().toString(36)}`,
      name: `Limit_${configs.length + 1}`,
      objectId: targetObj?.id || "",
      axis: "x",
      mode: "min",
      refFrame: ref,
      triggerVal: +cur.toFixed(3),
      hysteresis: 0.015,
      mmPerUnit: 1000,
      contactType: "NO",
      tagId: writableBoolTags[0]?.id || "",
      enabled: true,
      hardStop: true,
    };
    setConfigs((prev) => [...prev, item]);
  };

  const applyXYPreset = () => {
    const preset = buildXYPresetLimits(objects, tags, getMeshMap());
    if (preset.length === 0) {
      onLog("alm", "No 3D parts found in scene to generate X/Y limits.");
      return;
    }
    setConfigs(preset);
    onLog("ok", `Generated ${preset.length} X/Y Limit Switches. Move carriage & click 'Set 3D' to calibrate exact rail ends.`);
  };

  const handleCreateTags = async () => {
    setTagMsg(t("กำลังสร้างแท็ก...", "Creating tags..."));
    const res = await createStandardLimitTags(apiBase, tags);
    if (res.created > 0) {
      setTagMsg(t(`สร้างแล้ว ${res.created} แท็ก (X2–X5)`, `Created ${res.created} tags (X2–X5)`));
      onLog("ok", `Created ${res.created} PLC Limit Tags (LIM_X_HOME..LIM_Y_END).`);
    } else if (res.failed === 0) {
      setTagMsg(t("มีแท็ก X2–X5 ครบอยู่แล้ว", "Limit tags already exist"));
    } else {
      setTagMsg(t("สร้างอัตโนมัติไม่สำเร็จ — เพิ่มเองใน Tag Config", "Auto-create unavailable — add in Tag Config"));
    }
    window.setTimeout(() => setTagMsg(null), 3500);
  };

  const updateCfg = (id: string, patch: Partial<LimitSwitchConfig>) => {
    setConfigs((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeCfg = (id: string) => {
    setConfigs((prev) => prev.filter((c) => c.id !== id));
    prevRawRef.current.delete(id);
    prevOutRef.current.delete(id);
  };

  const captureFrom3D = (cfg: LimitSwitchConfig) => {
    const obj = objects.find((o) => o.id === cfg.objectId);
    if (!obj) return;
    const pos = readObjectAxisValue(obj, cfg.axis, cfg.refFrame, getMeshMap(), objects);
    updateCfg(cfg.id, { triggerVal: +pos.val.toFixed(3) });
    onLog("info", `[LIMIT] Calibrated ${cfg.name} = ${pos.val.toFixed(3)}m (${Math.round(pos.val * cfg.mmPerUnit)} mm)`);
  };

  const runAutoHoming = useCallback(
    (singleCfg?: LimitSwitchConfig) => {
      if (homingBusy) return;
      const targets = (singleCfg ? [singleCfg] : configsRef.current.filter((c) => c.enabled && c.mode === "min")).filter(
        (c) => Boolean(c.objectId)
      );
      if (targets.length === 0) {
        onLog("alm", "No enabled Min (Home) Limit Switch configured for Homing.");
        return;
      }

      setHomingBusy(true);
      onLog("cmd", `[HOMING] Starting Auto-Home for ${targets.length} axis(es)...`);

      const mm = getMeshMap();
      const objs = objectsRef.current;
      const startMap: HomingPlanMap = new Map();

      for (const cfg of targets) {
        const obj = objs.find((o) => o.id === cfg.objectId);
        if (!obj) continue;
        const axisIdx = cfg.axis === "x" ? 0 : cfg.axis === "y" ? 1 : 2;
        const existing: HomingPlan = startMap.get(obj.id) || {
          startPos: [obj.position[0], obj.position[1], obj.position[2]],
          targetPos: [obj.position[0], obj.position[1], obj.position[2]],
        };
        let targetWorld = cfg.triggerVal;
        if (cfg.refFrame === "relative" && obj.parentId) {
          const pObj = objs.find((o) => o.id === obj.parentId);
          if (pObj) targetWorld = pObj.position[axisIdx] + cfg.triggerVal;
        }
        existing.targetPos[axisIdx] = +targetWorld.toFixed(3);
        startMap.set(obj.id, existing);
      }

      const t0 = performance.now();
      const durationMs = 750;

      const step = (now: number) => {
        const u = Math.min(1, (now - t0) / durationMs);
        const ease = 1 - Math.pow(1 - u, 3);

        startMap.forEach((plan, objId) => {
          const mesh = mm.get(objId);
          if (mesh) {
            mesh.position.set(
              plan.startPos[0] + (plan.targetPos[0] - plan.startPos[0]) * ease,
              plan.startPos[1] + (plan.targetPos[1] - plan.startPos[1]) * ease,
              plan.startPos[2] + (plan.targetPos[2] - plan.startPos[2]) * ease
            );
          }
        });

        if (u < 1) {
          homingRafRef.current = window.requestAnimationFrame(step);
        } else {
          homingRafRef.current = null;
          onUpdateObjects((prev) =>
            prev.map((o) => {
              const plan = startMap.get(o.id);
              if (!plan) return o;
              return { ...o, position: [...plan.targetPos] as [number, number, number] };
            })
          );
          setHomingBusy(false);
          onLog("ok", `[HOMING] Complete — ${targets.map((x) => x.name).join(", ")} reached Home.`);
        }
      };

      homingRafRef.current = window.requestAnimationFrame(step);
    },
    [getMeshMap, homingBusy, onLog, onUpdateObjects]
  );

  if (!open) return null;

  return (
    <div className="lim-panel" role="dialog" aria-label="Limit Switches & Homing">
      <div className="lim-head">
        <span>{t("ลิมิตสวิตช์และโฮมมิ่ง (Limit Switches & Homing)", "Limit Switches & Homing (v3.0)")}</span>
        <div className="lim-head-acts">
          <label className="lim-chk-inline" title="Show 3D limit sensor plates on rail">
            <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} />
            <span>3D Pins</span>
          </label>
          <button type="button" className="lim-close" onClick={() => setOpen(false)} title="Close">×</button>
        </div>
      </div>

      <div className="lim-toolbar">
        <button type="button" className="lim-btn primary" onClick={addLimit}>
          + {t("เพิ่มลิมิต", "Add Limit")}
        </button>
        <button type="button" className="lim-btn" onClick={applyXYPreset} title="Auto-create 4 limits for X/Y Gantry">
          {t("ชุด X/Y 4 ตัว", "Auto X/Y (4)")}
        </button>
        <button type="button" className="lim-btn" onClick={handleCreateTags} title="Create LIM_X_HOME..LIM_Y_END tags (SIM_X2..X5)">
          {t("+ แท็ก X2–X5", "+ Tags X2–X5")}
        </button>
        <button
          type="button"
          className="lim-btn ok"
          disabled={homingBusy || configs.length === 0}
          onClick={() => runAutoHoming()}
          title="Drive all axes to Min (Home) Limits"
        >
          ⌂ {homingBusy ? t("กำลังโฮม...", "Homing...") : t("โฮมทุกแกน", "Home All")}
        </button>
        <button
          type="button"
          className="lim-btn danger"
          disabled={configs.length === 0}
          onClick={() => {
            setConfigs([]);
            prevRawRef.current.clear();
            prevOutRef.current.clear();
            syncLimitMarkers3D(sceneRef.current, [], new Map(), [], new Map(), false);
          }}
          title="Clear all limit switches & 3D pins"
        >
          {t("ล้างหมด", "Clear")}
        </button>
      </div>

      {tagMsg && <div className="lim-notice">{tagMsg}</div>}

      <div className="lim-body">
        {configs.length === 0 ? (
          <div className="lim-empty">
            {t(
              "ยังไม่มี Limit Switch — กด 'ชุด X/Y 4 ตัว' เพื่อสร้างลิมิตหัว-ท้ายแกน X/Y อัตโนมัติ หรือกด '+ เพิ่มลิมิต'",
              "No Limit Switches configured. Click 'Auto X/Y (4)' to generate Home/End limits for your X-Y gantry, or '+ Add Limit'."
            )}
          </div>
        ) : (
          configs.map((cfg) => {
            const st = runtimeMap.get(cfg.id);
            const rawHit = Boolean(st?.rawHit);
            const plcOut = Boolean(st?.plcOutput);
            const curVal = st ? st.currentVal : 0;
            const curMm = st ? st.currentMm : 0;
            const trigMm = Math.round(cfg.triggerVal * (cfg.mmPerUnit || 1000));

            return (
              <div key={cfg.id} className={`lim-card ${rawHit ? "tripped" : ""}`}>
                <div className="lim-row-top">
                  <span className={`lim-led ${rawHit ? "on" : ""}`} title={rawHit ? "Sensor Tripped" : "Clear"} />
                  <input
                    type="checkbox"
                    checked={cfg.enabled}
                    onChange={(e) => updateCfg(cfg.id, { enabled: e.target.checked })}
                    title="Enable / Disable"
                  />
                  <input
                    type="text"
                    className="lim-name-inp"
                    value={cfg.name}
                    onChange={(e) => updateCfg(cfg.id, { name: e.target.value })}
                  />
                  <span className={`lim-bit ${plcOut ? "hi" : "lo"}`} title="PLC Tag Output Bit">
                    {cfg.contactType}:{plcOut ? "1" : "0"}
                  </span>
                  {cfg.mode === "min" && (
                    <button
                      type="button"
                      className="lim-mini-btn"
                      disabled={homingBusy}
                      onClick={() => runAutoHoming(cfg)}
                      title="Home this axis"
                    >
                      ⌂
                    </button>
                  )}
                  <button type="button" className="lim-mini-btn danger" onClick={() => removeCfg(cfg.id)} title="Delete">
                    ×
                  </button>
                </div>

                <div className="lim-grid">
                  <label>
                    <span>Part</span>
                    <select
                      value={cfg.objectId}
                      onChange={(e) => {
                        const obj = objects.find((o) => o.id === e.target.value);
                        updateCfg(cfg.id, {
                          objectId: e.target.value,
                          refFrame: obj?.parentId ? "relative" : "world",
                        });
                      }}
                    >
                      <option value="">-- Select Part --</option>
                      {objects.map((o) => (
                        <option key={o.id} value={o.id}>{o.name}</option>
                      ))}
                    </select>
                  </label>

                  <label>
                    <span>Axis / End</span>
                    <div className="lim-inline-axis">
                      <select value={cfg.axis} onChange={(e) => updateCfg(cfg.id, { axis: e.target.value as LimitAxis })}>
                        <option value="x">X</option>
                        <option value="y">Y</option>
                        <option value="z">Z</option>
                      </select>
                      <select value={cfg.mode} onChange={(e) => updateCfg(cfg.id, { mode: e.target.value as LimitMode })}>
                        <option value="min">Min (Home ≤)</option>
                        <option value="max">Max (End ≥)</option>
                      </select>
                    </div>
                  </label>

                  <label>
                    <span>Trigger ({trigMm} mm)</span>
                    <div className="lim-inline-trig">
                      <input
                        type="number"
                        step="0.01"
                        value={cfg.triggerVal}
                        onChange={(e) => updateCfg(cfg.id, { triggerVal: Number(e.target.value) || 0 })}
                      />
                      <button
                        type="button"
                        className="lim-mini-btn"
                        onClick={() => captureFrom3D(cfg)}
                        title="Capture current 3D position of part"
                      >
                        Set 3D
                      </button>
                    </div>
                  </label>

                  <label>
                    <span>PLC Tag ({cfg.contactType})</span>
                    <div className="lim-inline-tag">
                      <select value={cfg.tagId} onChange={(e) => updateCfg(cfg.id, { tagId: e.target.value })}>
                        <option value="">-- Unbound --</option>
                        {writableBoolTags.map((tg) => (
                          <option key={tg.id} value={tg.id}>{tg.id}</option>
                        ))}
                      </select>
                      <select
                        value={cfg.contactType}
                        onChange={(e) => updateCfg(cfg.id, { contactType: e.target.value as ContactType })}
                        title="NO = 1 when hit | NC = 0 when hit (fail-safe)"
                      >
                        <option value="NO">NO</option>
                        <option value="NC">NC</option>
                      </select>
                    </div>
                  </label>
                </div>

                <div className="lim-foot-row">
                  <span className="lim-live-pos">
                    Live: <b>{curVal.toFixed(3)}m</b> ({curMm} mm)
                  </span>
                  <select
                    className="lim-ref-sel"
                    value={cfg.refFrame}
                    onChange={(e) => updateCfg(cfg.id, { refFrame: e.target.value as RefFrame })}
                    title="World vs Relative to Parent"
                  >
                    <option value="world">World</option>
                    <option value="relative">Rel.Parent</option>
                  </select>
                  <label className="lim-chk-inline" title="Clamp carriage at limit during simulation">
                    <input
                      type="checkbox"
                      checked={cfg.hardStop}
                      onChange={(e) => updateCfg(cfg.id, { hardStop: e.target.checked })}
                    />
                    <span>Stop</span>
                  </label>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="lim-status-foot">
        <span>{configs.filter((c) => c.enabled).length}/{configs.length} active</span>
        <span>Tip: Move part to rail end → click <b>Set 3D</b></span>
      </div>
    </div>
  );
}
