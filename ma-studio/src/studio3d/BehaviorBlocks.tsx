import { useState } from "react";
import {
  BEHAVIOR_META,
  BEHAVIOR_ORDER,
  BEHAVIOR_PRESETS,
  cloneBehavior,
  createDefaultBehavior,
  getBehaviorIoPins,
  type BehaviorPreset,
  type BehaviorType,
  type FlowAxis,
  type MotionAxis,
  type PartBehavior,
  type SpawnerTriggerMode,
  type WorkpieceMaterialType,
  type WorkpieceShape,
} from "./behaviors";
import type { SceneObjectItem } from "./catalog";

interface TagOption {
  id: string;
  data_type: string;
}

interface BehaviorBlocksProps {
  lang: "en" | "th";
  objectItem: SceneObjectItem;
  allObjects: SceneObjectItem[];
  behaviors: PartBehavior[];
  tags: TagOption[];
  onChangeBehaviors: (next: PartBehavior[]) => void;
  onManualSpawn?: (behaviorId: string) => void;
}

function toNum(raw: string, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export default function BehaviorBlocks({
  lang,
  objectItem,
  allObjects,
  behaviors,
  tags,
  onChangeBehaviors,
  onManualSpawn,
}: BehaviorBlocksProps) {
  const [showPicker, setShowPicker] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const isTh = lang === "th";
  const cloneTargets = allObjects.filter((o) => o.id !== objectItem.id);

  const addBlock = (type: BehaviorType) => {
    const nextBlock = createDefaultBehavior(type);
    onChangeBehaviors([...behaviors, nextBlock]);
    setShowPicker(false);
  };

  const applyPreset = (preset: BehaviorPreset) => {
    const created = preset.build();
    onChangeBehaviors([...behaviors, ...created]);
    setShowPicker(false);
  };

  const replaceBlock = (updated: PartBehavior) => {
    onChangeBehaviors(behaviors.map((item) => (item.id === updated.id ? updated : item)));
  };

  const duplicateBlock = (b: PartBehavior) => {
    const idx = behaviors.findIndex((x) => x.id === b.id);
    const copy = cloneBehavior(b);
    const next = [...behaviors];
    next.splice(idx + 1, 0, copy);
    onChangeBehaviors(next);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= behaviors.length) return;
    const next = [...behaviors];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChangeBehaviors(next);
  };

  const removeBlock = (id: string) => {
    onChangeBehaviors(behaviors.filter((item) => item.id !== id));
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTagSelect = (
    value: string,
    onChange: (val: string) => void,
    placeholder: string
  ) => (
    <select
      className="eng-select mono"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{placeholder}</option>
      {tags.map((t) => (
        <option key={t.id} value={t.id}>
          {t.id} ({t.data_type})
        </option>
      ))}
    </select>
  );

  return (
    <div className="bhv-panel">
      <div className="bhv-target-bar">
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span style={{ fontSize: 9, color: "var(--text-muted)", letterSpacing: 0.4 }}>
            {isTh ? "บล็อกไดอะแกรมของชิ้นส่วน" : "BLOCK DIAGRAM TARGET"}
          </span>
          <span
            className="mono"
            style={{ fontSize: 11, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}
          >
            {objectItem.name}
          </span>
        </div>
        <span className="bhv-count-pill mono">
          {behaviors.length} {isTh ? "บล็อก" : "BLK"}
        </span>
      </div>

      {/* Quick 1-Click Engineering Presets */}
      <div className="bhv-presets">
        <div className="bhv-presets-label">
          {isTh ? "ชุดคำสั่งลัด (1 คลิก)" : "QUICK PRESETS"}
        </div>
        <div className="bhv-presets-grid">
          {BEHAVIOR_PRESETS.map((preset) => (
            <button
              key={preset.id}
              className="eng-btn sm bhv-preset-btn"
              onClick={() => applyPreset(preset)}
            >
              {isTh ? preset.labelTh : preset.labelEn}
            </button>
          ))}
        </div>
      </div>

      {/* Stacked Flow Diagram */}
      {behaviors.length === 0 ? (
        <div className="bhv-empty">
          {isTh
            ? "วัตถุนี้ยังเป็นโมเดลนิ่ง — กดชุดคำสั่งลัดด้านบน หรือกด '+ เพิ่มบล็อกคำสั่ง' ด้านล่างเพื่อสร้างแอนิเมชัน/พฤติกรรมเอง"
            : "Static 3D object. Use a preset above or click '+ Add Behavior Block' below to build custom animations & logic."}
        </div>
      ) : (
        <div className="bhv-stack">
          {behaviors.map((b, idx) => {
            const meta = BEHAVIOR_META[b.type];
            const pins = getBehaviorIoPins(b);
            const isCollapsed = Boolean(collapsed[b.id]);

            return (
              <div key={b.id} className="bhv-stack-item">
                {idx > 0 && (
                  <div className="bhv-connector">
                    <span className="bhv-connector-arrow">▼</span>
                  </div>
                )}

                <div
                  className={`bhv-card ${b.enabled ? "" : "disabled"}`}
                  style={{ borderLeftColor: meta.color }}
                >
                  <div className="bhv-head">
                    <div className="bhv-head-left">
                      <input
                        type="checkbox"
                        checked={b.enabled}
                        onChange={(e) => replaceBlock({ ...b, enabled: e.target.checked })}
                        title={isTh ? "เปิด/ปิดบล็อกนี้" : "Enable/Disable block"}
                      />
                      <button
                        type="button"
                        className="bhv-badge-btn"
                        style={{ background: meta.color }}
                        onClick={() => toggleCollapse(b.id)}
                      >
                        <span>{isCollapsed ? "▸" : "▾"}</span>
                        <span>{isTh ? meta.labelTh : meta.labelEn}</span>
                      </button>
                    </div>

                    <div className="bhv-head-actions">
                      <button
                        className="bhv-mini-act"
                        disabled={idx === 0}
                        onClick={() => moveBlock(idx, -1)}
                        title={isTh ? "เลื่อนขึ้น" : "Move up"}
                      >
                        ↑
                      </button>
                      <button
                        className="bhv-mini-act"
                        disabled={idx === behaviors.length - 1}
                        onClick={() => moveBlock(idx, 1)}
                        title={isTh ? "เลื่อนลง" : "Move down"}
                      >
                        ↓
                      </button>
                      <button
                        className="bhv-mini-act"
                        onClick={() => duplicateBlock(b)}
                        title={isTh ? "คัดลอกบล็อก" : "Duplicate block"}
                      >
                        ❐
                      </button>
                      <button
                        className="bhv-mini-act danger"
                        onClick={() => removeBlock(b.id)}
                        title={isTh ? "ลบบล็อกนี้" : "Remove block"}
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  {(pins.inputs.length > 0 || pins.outputs.length > 0) && (
                    <div className="bhv-io-strip mono">
                      {pins.inputs.map((pin) => (
                        <span key={`in-${pin}`} className="bhv-pin pin-in">
                          IN → {pin}
                        </span>
                      ))}
                      {pins.outputs.map((pin) => (
                        <span key={`out-${pin}`} className="bhv-pin pin-out">
                          OUT ← {pin}
                        </span>
                      ))}
                    </div>
                  )}

                  {!isCollapsed && (
                    <div className="bhv-body">
                      {/* 1. WORKPIECE BLOCK */}
                      {b.type === "workpiece" && (
                        <>
                          <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                            <input
                              type="checkbox"
                              checked={b.collide}
                              onChange={(e) => replaceBlock({ ...b, collide: e.target.checked })}
                            />
                            <span>{isTh ? "กันชนไม่ทะลุกัน / หยุดเมื่อชนสต็อปเปอร์" : "Collision Stop (Anti-Clip)"}</span>
                          </label>
                          <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                            <input
                              type="checkbox"
                              checked={b.isMetal}
                              onChange={(e) => replaceBlock({ ...b, isMetal: e.target.checked })}
                            />
                            <span>{isTh ? "เป็นโลหะ (จับด้วย Inductive ได้)" : "Metal (Triggers Inductive)"}</span>
                          </label>
                          <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                            <input
                              type="checkbox"
                              checked={b.canMark}
                              onChange={(e) => replaceBlock({ ...b, canMark: e.target.checked })}
                            />
                            <span>{isTh ? "รับรอยเลเซอร์ / รอยเจาะ / รอยเชื่อม" : "Allow Laser / Drill / Weld Mark"}</span>
                          </label>
                          <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                            <input
                              type="checkbox"
                              checked={b.allowPush}
                              onChange={(e) => replaceBlock({ ...b, allowPush: e.target.checked })}
                            />
                            <span>{isTh ? "ถูกกระบอกลมผลัก/ดีดได้" : "Pushable by Tool(Pusher)"}</span>
                          </label>
                          <label className="form-checkbox-row" style={{ fontSize: 10.5 }}>
                            <input
                              type="checkbox"
                              checked={b.isTemplateOnly}
                              onChange={(e) =>
                                replaceBlock({ ...b, isTemplateOnly: e.target.checked })
                              }
                            />
                            <span>
                              {isTh
                                ? "ใช้เป็นแม่พิมพ์เท่านั้น (ซ่อนตัวจริงตอน SIM)"
                                : "Template only (hide master during SIM)"}
                            </span>
                          </label>
                          <div className="bhv-row">
                            <span>{isTh ? "ความฝืดผิว" : "Grip"}</span>
                            <input
                              className="eng-input mono"
                              type="number"
                              step={0.1}
                              min={0.1}
                              max={2.0}
                              value={b.friction}
                              onChange={(e) =>
                                replaceBlock({
                                  ...b,
                                  friction: Math.max(0.1, Math.min(2, toNum(e.target.value, 1))),
                                })
                              }
                            />
                          </div>
                        </>
                      )}

                      {/* 2. SPAWNER BLOCK */}
                      {b.type === "spawner" && (
                        <>
                          <div className="bhv-grid-2">
                            <button
                              className={`eng-btn sm ${b.sourceMode === "shape" ? "primary" : ""}`}
                              onClick={() => replaceBlock({ ...b, sourceMode: "shape" })}
                            >
                              {isTh ? "ทรงเรขาคณิต" : "Shape"}
                            </button>
                            <button
                              className={`eng-btn sm ${b.sourceMode === "clone_part" ? "primary" : ""}`}
                              onClick={() => replaceBlock({ ...b, sourceMode: "clone_part" })}
                            >
                              {isTh ? "โคลนชิ้นในฉาก" : "Clone Part"}
                            </button>
                          </div>

                          {b.sourceMode === "shape" ? (
                            <>
                              <div className="bhv-row">
                                <span>{isTh ? "รูปทรง" : "Shape"}</span>
                                <select
                                  className="eng-select"
                                  value={b.shape}
                                  onChange={(e) =>
                                    replaceBlock({ ...b, shape: e.target.value as WorkpieceShape })
                                  }
                                >
                                  <option value="box">{isTh ? "กล่องสี่เหลี่ยม" : "Box"}</option>
                                  <option value="cylinder">{isTh ? "ทรงกระบอก" : "Cylinder"}</option>
                                  <option value="hex">{isTh ? "หกเหลี่ยม" : "Hexagon"}</option>
                                  <option value="star">{isTh ? "รูปดาว 5 แฉก" : "5-Point Star"}</option>
                                  <option value="ring">{isTh ? "วงแหวน/ท่อ" : "Ring / Washer"}</option>
                                </select>
                              </div>
                              <div className="bhv-row">
                                <span>{isTh ? "วัสดุ" : "Material"}</span>
                                <select
                                  className="eng-select"
                                  value={b.material}
                                  onChange={(e) => {
                                    const mat = e.target.value as WorkpieceMaterialType;
                                    const isMetal = mat === "aluminum" || mat === "steel";
                                    const defaultColor =
                                      mat === "aluminum"
                                        ? "#cfd6df"
                                        : mat === "steel"
                                        ? "#56606d"
                                        : mat === "plastic"
                                        ? "#38bdf8"
                                        : "#cda069";
                                    replaceBlock({ ...b, material: mat, isMetal, color: defaultColor });
                                  }}
                                >
                                  <option value="cardboard">{isTh ? "กระดาษ (ไม่โลหะ)" : "Cardboard"}</option>
                                  <option value="plastic">{isTh ? "พลาสติก (ไม่โลหะ)" : "Plastic"}</option>
                                  <option value="aluminum">{isTh ? "อลูมิเนียม (โลหะ)" : "Aluminum"}</option>
                                  <option value="steel">{isTh ? "เหล็ก (โลหะ)" : "Steel"}</option>
                                </select>
                              </div>
                              <div className="form-field">
                                <label>{isTh ? "ขนาด W / H / D (mm)" : "Size W / H / D (mm)"}</label>
                                <div className="vec3-grid">
                                  <input
                                    className="eng-input mono"
                                    type="number"
                                    step={20}
                                    min={50}
                                    max={600}
                                    value={b.widthMm}
                                    onChange={(e) =>
                                      replaceBlock({
                                        ...b,
                                        widthMm: Math.max(50, toNum(e.target.value, 260)),
                                      })
                                    }
                                  />
                                  <input
                                    className="eng-input mono"
                                    type="number"
                                    step={20}
                                    min={30}
                                    max={500}
                                    value={b.heightMm}
                                    onChange={(e) =>
                                      replaceBlock({
                                        ...b,
                                        heightMm: Math.max(30, toNum(e.target.value, 160)),
                                      })
                                    }
                                  />
                                  <input
                                    className="eng-input mono"
                                    type="number"
                                    step={20}
                                    min={50}
                                    max={600}
                                    value={b.depthMm}
                                    onChange={(e) =>
                                      replaceBlock({
                                        ...b,
                                        depthMm: Math.max(50, toNum(e.target.value, 260)),
                                      })
                                    }
                                  />
                                </div>
                              </div>
                              <div className="bhv-row">
                                <span>{isTh ? "สีผิวชิ้นงาน" : "Color"}</span>
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                  <input
                                    type="color"
                                    value={b.color}
                                    onChange={(e) => replaceBlock({ ...b, color: e.target.value })}
                                    className="bhv-color-input"
                                  />
                                  <span className="mono" style={{ fontSize: 10 }}>
                                    {b.color}
                                  </span>
                                </div>
                              </div>
                            </>
                          ) : (
                            <div className="form-field">
                              <label>{isTh ? "ต้นแบบที่จะโคลนออกมา" : "Source Part To Clone"}</label>
                              <select
                                className="eng-select"
                                value={b.sourceObjectId}
                                onChange={(e) => replaceBlock({ ...b, sourceObjectId: e.target.value })}
                              >
                                <option value="">
                                  {isTh ? "-- เลือกชิ้นในฉาก (เช่น มอเตอร์) --" : "-- Select scene part --"}
                                </option>
                                {cloneTargets.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="bhv-divider" />

                          <div className="bhv-row">
                            <span>{isTh ? "โหมดปล่อย" : "Trigger"}</span>
                            <select
                              className="eng-select"
                              value={b.triggerMode}
                              onChange={(e) =>
                                replaceBlock({
                                  ...b,
                                  triggerMode: e.target.value as SpawnerTriggerMode,
                                })
                              }
                            >
                              <option value="auto">{isTh ? "อัตโนมัติตามเวลา" : "Auto Interval"}</option>
                              <option value="tag">{isTh ? "เมื่อ Tag เป็น ON (ขอบขาขึ้น)" : "On Tag Rising Edge"}</option>
                              <option value="manual">{isTh ? "กดมืออย่างเดียว" : "Manual Only"}</option>
                            </select>
                          </div>

                          {b.triggerMode === "tag" && (
                            <div className="bhv-row">
                              <span>Trigger Tag</span>
                              {renderTagSelect(
                                b.triggerTag,
                                (val) => replaceBlock({ ...b, triggerTag: val }),
                                "-- Select Tag --"
                              )}
                            </div>
                          )}

                          <div className="bhv-grid-3">
                            <div className="form-field">
                              <label>{isTh ? "ถี่ (วิ)" : "Int (s)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.5}
                                min={0.4}
                                max={60}
                                value={b.intervalSec}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    intervalSec: Math.max(0.4, toNum(e.target.value, 2.5)),
                                  })
                                }
                              />
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "สูงสุด(0=∞)" : "Max(0=∞)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                min={0}
                                max={99}
                                value={b.maxCount}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    maxCount: Math.max(0, toNum(e.target.value, 5)),
                                  })
                                }
                              />
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "สูง Y (m)" : "Off Y (m)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.spawnOffsetY}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    spawnOffsetY: toNum(e.target.value, 0),
                                  })
                                }
                              />
                            </div>
                          </div>

                          <div className="form-field">
                            <label>
                              {isTh ? "สุ่มเยื้อง X / Z (mm) & เอียง (±°)" : "Random Jitter X / Z (mm) & Yaw (±°)"}
                            </label>
                            <div className="vec3-grid">
                              <input
                                className="eng-input mono"
                                type="number"
                                min={0}
                                max={250}
                                step={10}
                                value={b.randomPosXMm}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    randomPosXMm: Math.max(0, toNum(e.target.value, 0)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                min={0}
                                max={250}
                                step={10}
                                value={b.randomPosZMm}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    randomPosZMm: Math.max(0, toNum(e.target.value, 0)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                min={0}
                                max={180}
                                step={15}
                                value={b.randomAngleDeg}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    randomAngleDeg: Math.max(0, toNum(e.target.value, 0)),
                                  })
                                }
                              />
                            </div>
                          </div>

                          <div className="bhv-grid-3">
                            <label className="form-checkbox-row" style={{ fontSize: 9.5 }}>
                              <input
                                type="checkbox"
                                checked={b.collide}
                                onChange={(e) => replaceBlock({ ...b, collide: e.target.checked })}
                              />
                              <span>{isTh ? "กันชน" : "Collide"}</span>
                            </label>
                            <label className="form-checkbox-row" style={{ fontSize: 9.5 }}>
                              <input
                                type="checkbox"
                                checked={b.isMetal}
                                onChange={(e) => replaceBlock({ ...b, isMetal: e.target.checked })}
                              />
                              <span>{isTh ? "โลหะ" : "Metal"}</span>
                            </label>
                            <label className="form-checkbox-row" style={{ fontSize: 9.5 }}>
                              <input
                                type="checkbox"
                                checked={b.canMark}
                                onChange={(e) => replaceBlock({ ...b, canMark: e.target.checked })}
                              />
                              <span>{isTh ? "มาร์กได้" : "Mark"}</span>
                            </label>
                          </div>

                          {onManualSpawn && (
                            <button
                              className="eng-btn sm primary"
                              style={{ width: "100%" }}
                              onClick={() => onManualSpawn(b.id)}
                            >
                              + {isTh ? "ปล่อยชิ้นงานทันที 1 ชิ้น" : "Spawn 1 Now"}
                            </button>
                          )}
                        </>
                      )}

                      {/* 3. CARRIER BLOCK */}
                      {b.type === "carrier" && (
                        <>
                          <div className="bhv-grid-2">
                            <div className="form-field">
                              <label>{isTh ? "ทิศทางพาวิ่ง" : "Flow Axis"}</label>
                              <select
                                className="eng-select mono"
                                value={b.axis}
                                onChange={(e) =>
                                  replaceBlock({ ...b, axis: e.target.value as FlowAxis })
                                }
                              >
                                <option value="x+">+X (Right)</option>
                                <option value="x-">-X (Left)</option>
                                <option value="z+">+Z (Front)</option>
                                <option value="z-">-Z (Back)</option>
                              </select>
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "เร็วฐาน (m/s)" : "Base (m/s)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.05}
                                max={4}
                                value={b.baseSpeedMps}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    baseSpeedMps: Math.max(0.05, toNum(e.target.value, 0.65)),
                                  })
                                }
                              />
                            </div>
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "Tag ความเร็ว" : "Speed Tag"}</span>
                            {renderTagSelect(
                              b.speedTag,
                              (val) => replaceBlock({ ...b, speedTag: val }),
                              isTh ? "-- ใช้ความเร็วฐาน --" : "-- Fixed Base Speed --"
                            )}
                          </div>
                          {b.speedTag && (
                            <div className="bhv-row">
                              <span>{isTh ? "ตัวคูณ m/s" : "Scale Factor"}</span>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.005}
                                min={0.001}
                                value={b.hzToMpsScale}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    hzToMpsScale: Math.max(0.001, toNum(e.target.value, 0.025)),
                                  })
                                }
                              />
                            </div>
                          )}
                          <div className="bhv-row">
                            <span>{isTh ? "Tag สั่งเดิน" : "Enable Tag"}</span>
                            {renderTagSelect(
                              b.enableTag,
                              (val) => replaceBlock({ ...b, enableTag: val }),
                              isTh ? "-- เดินตลอด --" : "-- Always ON --"
                            )}
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "Tag สั่งหยุด" : "Halt Tag"}</span>
                            {renderTagSelect(
                              b.haltTag,
                              (val) => replaceBlock({ ...b, haltTag: val }),
                              isTh ? "-- ไม่กำหนด --" : "-- None --"
                            )}
                          </div>
                          <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                            <input
                              type="checkbox"
                              checked={b.requireDriveCoupling}
                              onChange={(e) =>
                                replaceBlock({ ...b, requireDriveCoupling: e.target.checked })
                              }
                            />
                            <span>
                              {isTh
                                ? "บังคับต่อมอเตอร์+พูลเลย์ (Strict Physics)"
                                : "Require Motor + Pulley Coupling"}
                            </span>
                          </label>
                        </>
                      )}

                      {/* 4. LINEAR MOTION BLOCK (TAG TRIGGER OR PING-PONG LOOP) */}
                      {b.type === "linear" && (
                        <>
                          <div className="bhv-grid-2">
                            <button
                              className={`eng-btn sm ${b.playMode === "tag" ? "primary" : ""}`}
                              onClick={() => replaceBlock({ ...b, playMode: "tag" })}
                            >
                              {isTh ? "สั่งด้วย Tag" : "Tag Trigger"}
                            </button>
                            <button
                              className={`eng-btn sm ${b.playMode === "pingpong" ? "primary" : ""}`}
                              onClick={() => replaceBlock({ ...b, playMode: "pingpong" })}
                            >
                              {isTh ? "วนลูปไป-กลับ" : "Ping-Pong Loop"}
                            </button>
                            <button
                              className={`eng-btn sm ${b.playMode === "position" ? "primary" : ""}`}
                              onClick={() => replaceBlock({ ...b, playMode: "position" })}
                            >{lang === "th" ? "ตำแหน่ง (D)" : "Position (D)"}</button>
                          </div>
      {b.playMode === "position" && (
        <div className="beh-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 4, width: "100%" }}>
          <label style={{ fontSize: 11, color: "#94a3b8" }}>{lang === "th" ? "ค่า PLC สูงสุด (100%)" : "PLC Max Value"}</label>
          <input
            type="number"
            min={1}
            step={10}
            value={b.posMax ?? 100}
            onChange={(e) => replaceBlock({ ...b, posMax: Math.max(1, Number(e.target.value) || 100) })}
            style={{ width: 84, padding: "2px 6px", fontSize: 11 }}
          />
        </div>
      )}

                          <div className="bhv-row">
                            <span>{b.playMode === "pingpong" ? (isTh ? "Tag เปิดลูป" : "Gate Tag") : (isTh ? "Tag สั่งเลื่อน" : "Trigger Tag")}</span>
                            {renderTagSelect(
                              b.triggerTag,
                              (val) => replaceBlock({ ...b, triggerTag: val }),
                              b.playMode === "pingpong"
                                ? isTh
                                  ? "-- วนลูปอัตโนมัติทันที --"
                                  : "-- Auto Loop Always --"
                                : isTh
                                ? "-- เลือก Tag (เช่น M0) --"
                                : "-- Pick Trigger Tag --"
                            )}
                          </div>

                          <div className="vec3-grid">
                            <div className="form-field">
                              <label>{isTh ? "แกน" : "Axis"}</label>
                              <select
                                className="eng-select mono"
                                value={b.axis}
                                onChange={(e) =>
                                  replaceBlock({ ...b, axis: e.target.value as MotionAxis })
                                }
                              >
                                <option value="x">X</option>
                                <option value="y">Y</option>
                                <option value="z">Z</option>
                              </select>
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "ระยะ(m)" : "Dist(m)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.distanceM}
                                onChange={(e) =>
                                  replaceBlock({ ...b, distanceM: toNum(e.target.value, -0.35) })
                                }
                              />
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "เร็ว(m/s)" : "Spd"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.05}
                                value={b.speedMps}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    speedMps: Math.max(0.05, toNum(e.target.value, 0.55)),
                                  })
                                }
                              />
                            </div>
                          </div>

                          {b.playMode === "pingpong" && (
                            <div className="bhv-row">
                              <span>{isTh ? "พักปลายทาง(วิ)" : "Dwell (sec)"}</span>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.1}
                                min={0}
                                max={10}
                                value={b.dwellSec}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    dwellSec: Math.max(0, toNum(e.target.value, 0.4)),
                                  })
                                }
                              />
                            </div>
                          )}

                          <div className="bhv-grid-2">
                            <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                              <input
                                type="checkbox"
                                checked={b.invert}
                                onChange={(e) => replaceBlock({ ...b, invert: e.target.checked })}
                              />
                              <span>{isTh ? "กลับลอจิก (OFF=ทำ)" : "Invert logic"}</span>
                            </label>
                            <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                              <input
                                type="checkbox"
                                checked={b.returnHome}
                                onChange={(e) => replaceBlock({ ...b, returnHome: e.target.checked })}
                              />
                              <span>{isTh ? "ดึงกลับจุดเดิม" : "Return Home"}</span>
                            </label>
                          </div>

                          <div className="bhv-divider" />
                          <div className="bhv-row">
                            <span>{isTh ? "Limit กลับสุด" : "At Home Tag"}</span>
                            {renderTagSelect(
                              b.atHomeTag,
                              (val) => replaceBlock({ ...b, atHomeTag: val }),
                              isTh ? "-- ไม่ส่ง Limit --" : "-- None --"
                            )}
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "Limit ยืดสุด" : "At End Tag"}</span>
                            {renderTagSelect(
                              b.atEndTag,
                              (val) => replaceBlock({ ...b, atEndTag: val }),
                              isTh ? "-- ไม่ส่ง Limit --" : "-- None --"
                            )}
                          </div>
                        </>
                      )}

                      {/* 5. ROTATE MOTION BLOCK (CONTINUOUS / STEP / PING-PONG LOOP) */}
                      {b.type === "rotate" && (
                        <>
                          <div className="bhv-row">
                            <span>{isTh ? "Tag สั่งหมุน" : "Trigger Tag"}</span>
                            {renderTagSelect(
                              b.triggerTag,
                              (val) => replaceBlock({ ...b, triggerTag: val }),
                              isTh ? "-- หมุนอัตโนมัติ / เลือก Tag --" : "-- Always / Select Tag --"
                            )}
                          </div>
                          <div className="bhv-grid-2">
                            <div className="form-field">
                              <label>{isTh ? "แกนหมุน" : "Axis"}</label>
                              <select
                                className="eng-select mono"
                                value={b.axis}
                                onChange={(e) =>
                                  replaceBlock({ ...b, axis: e.target.value as MotionAxis })
                                }
                              >
                                <option value="x">X</option>
                                <option value="y">Y</option>
                                <option value="z">Z</option>
                              </select>
                            </div>
                            <div className="form-field">
                              <label>{isTh ? "โหมดหมุน" : "Mode"}</label>
                              <select
                                className="eng-select"
                                value={b.mode}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    mode: e.target.value as "continuous" | "step" | "pingpong",
                                  })
                                }
                              >
                                <option value="continuous">{isTh ? "หมุนต่อเนื่อง" : "Continuous"}</option>
                                <option value="step">{isTh ? "หมุนทีละมุม" : "Step Index"}</option>
                                <option value="pingpong">{isTh ? "ส่ายไป-กลับ (Loop)" : "Swing Loop"}</option>
                              </select>
                            </div>
                          </div>
                          <div className="bhv-grid-2">
                            <div className="form-field">
                              <label>{isTh ? "ความเร็ว (°/s)" : "Speed (°/s)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={30}
                                min={5}
                                value={b.speedDegSec}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    speedDegSec: Math.max(5, toNum(e.target.value, 420)),
                                  })
                                }
                              />
                            </div>
                            {(b.mode === "step" || b.mode === "pingpong") && (
                              <div className="form-field">
                                <label>{isTh ? "มุมเป้า (°)" : "Target (°)"}</label>
                                <input
                                  className="eng-input mono"
                                  type="number"
                                  step={15}
                                  value={b.stepAngleDeg}
                                  onChange={(e) =>
                                    replaceBlock({
                                      ...b,
                                      stepAngleDeg: toNum(e.target.value, 90),
                                    })
                                  }
                                />
                              </div>
                            )}
                          </div>
                          {b.mode === "pingpong" && (
                            <div className="bhv-row">
                              <span>{isTh ? "พักสุดมุม(วิ)" : "Dwell (sec)"}</span>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.1}
                                min={0}
                                max={10}
                                value={b.dwellSec}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    dwellSec: Math.max(0, toNum(e.target.value, 0.35)),
                                  })
                                }
                              />
                            </div>
                          )}
                          <div className="bhv-row">
                            <span>{isTh ? "Tag ความเร็ว" : "Speed Tag"}</span>
                            {renderTagSelect(
                              b.speedTag,
                              (val) => replaceBlock({ ...b, speedTag: val }),
                              isTh ? "-- ใช้ค่าคงที่ --" : "-- Fixed Speed --"
                            )}
                          </div>
                          <div className="bhv-grid-2">
                            <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                              <input
                                type="checkbox"
                                checked={b.invert}
                                onChange={(e) => replaceBlock({ ...b, invert: e.target.checked })}
                              />
                              <span>{isTh ? "หมุนย้อนทาง" : "Reverse"}</span>
                            </label>
                            {b.mode === "step" && (
                              <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                                <input
                                  type="checkbox"
                                  checked={b.returnHome}
                                  onChange={(e) =>
                                    replaceBlock({ ...b, returnHome: e.target.checked })
                                  }
                                />
                                <span>{isTh ? "กลับมุม 0°" : "Return 0°"}</span>
                              </label>
                            )}
                          </div>
                          {b.mode === "step" && (
                            <div className="bhv-row">
                              <span>{isTh ? "Tag ถึงมุม" : "Done Tag"}</span>
                              {renderTagSelect(
                                b.doneTag,
                                (val) => replaceBlock({ ...b, doneTag: val }),
                                isTh ? "-- ไม่ส่ง --" : "-- None --"
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {/* 6. SENSOR BLOCK */}
                      {b.type === "sensor" && (
                        <>
                          <div className="bhv-row">
                            <span>{isTh ? "ส่งออก Tag" : "Output Tag"}</span>
                            {renderTagSelect(
                              b.outputTag,
                              (val) => replaceBlock({ ...b, outputTag: val }),
                              isTh ? "-- เลือก Tag (เช่น X0) --" : "-- Select Tag --"
                            )}
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "ตัวกรอง" : "Detect"}</span>
                            <select
                              className="eng-select"
                              value={b.filter}
                              onChange={(e) =>
                                replaceBlock({
                                  ...b,
                                  filter: e.target.value as "all" | "metal" | "non_metal",
                                })
                              }
                            >
                              <option value="all">{isTh ? "ทุกชิ้นงาน" : "All Workpieces"}</option>
                              <option value="metal">{isTh ? "เฉพาะโลหะ" : "Metal Only"}</option>
                              <option value="non_metal">{isTh ? "เฉพาะไม่โลหะ" : "Non-Metal Only"}</option>
                            </select>
                          </div>
                          <div className="form-field">
                            <label>{isTh ? "ขนาดโซนจับ X / Y / Z (m)" : "Zone Size X / Y / Z (m)"}</label>
                            <div className="vec3-grid">
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.05}
                                value={b.rangeX}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeX: Math.max(0.05, toNum(e.target.value, 0.24)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.05}
                                value={b.rangeY}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeY: Math.max(0.05, toNum(e.target.value, 0.5)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.05}
                                value={b.rangeZ}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeZ: Math.max(0.05, toNum(e.target.value, 0.95)),
                                  })
                                }
                              />
                            </div>
                          </div>
                          <div className="form-field">
                            <label>{isTh ? "เยื้องศูนย์โซน Offset X / Y / Z (m)" : "Zone Offset X / Y / Z (m)"}</label>
                            <div className="vec3-grid">
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetX}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetX: toNum(e.target.value, 0) })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetY}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetY: toNum(e.target.value, 0.45) })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetZ}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetZ: toNum(e.target.value, -0.45) })
                                }
                              />
                            </div>
                          </div>
                          <div className="bhv-grid-2">
                            <div className="form-field">
                              <label>{isTh ? "ค้างสัญญาณ(ms)" : "Hold (ms)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={20}
                                min={0}
                                max={5000}
                                value={b.holdMs}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    holdMs: Math.max(0, toNum(e.target.value, 80)),
                                  })
                                }
                              />
                            </div>
                            <label
                              className="form-checkbox-row"
                              style={{ fontSize: 10, alignSelf: "end", paddingBottom: 4 }}
                            >
                              <input
                                type="checkbox"
                                checked={b.invertOutput}
                                onChange={(e) =>
                                  replaceBlock({ ...b, invertOutput: e.target.checked })
                                }
                              />
                              <span>{isTh ? "ขั้ว NC (ปกติ ON)" : "Invert (NC)"}</span>
                            </label>
                          </div>
                        </>
                      )}

                      {/* 7. TOOL ACTION BLOCK */}
                      {b.type === "tool" && (
                        <>
                          <div className="bhv-row">
                            <span>{isTh ? "ชนิดงาน" : "Tool Kind"}</span>
                            <select
                              className="eng-select"
                              value={b.toolKind}
                              onChange={(e) =>
                                replaceBlock({
                                  ...b,
                                  toolKind: e.target.value as "laser" | "drill" | "weld" | "pusher",
                                })
                              }
                            >
                              <option value="drill">{isTh ? "สว่านเจาะ (เจาะรูบนผิว)" : "Drill (Hole Mark)"}</option>
                              <option value="laser">{isTh ? "เลเซอร์มาร์ก (ยิงลาย)" : "Laser Marker"}</option>
                              <option value="weld">{isTh ? "หัวเชื่อม (อาร์คไฟ+รอยเชื่อม)" : "Welder (Arc + Spot)"}</option>
                              <option value="pusher">{isTh ? "กระบอกลม (ผลัก/ดีดชิ้นงาน)" : "Push / Reject"}</option>
                            </select>
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "Tag สั่งทำงาน" : "Trigger Tag"}</span>
                            {renderTagSelect(
                              b.triggerTag,
                              (val) => replaceBlock({ ...b, triggerTag: val }),
                              isTh ? "-- เลือก Tag (เช่น M0) --" : "-- Select Tag --"
                            )}
                          </div>
                          <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                            <input
                              type="checkbox"
                              checked={b.alwaysOn}
                              onChange={(e) => replaceBlock({ ...b, alwaysOn: e.target.checked })}
                            />
                            <span>{isTh ? "ทำงานตลอดโดยไม่รอ Tag" : "Always active (ignore Tag)"}</span>
                          </label>

                          <div className="bhv-grid-2">
                            <div className="form-field">
                              <label>{isTh ? "ระยะถึง (m)" : "Reach (m)"}</label>
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.1}
                                value={b.reachM}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    reachM: Math.max(0.1, toNum(e.target.value, 0.75)),
                                  })
                                }
                              />
                            </div>
                            {b.toolKind === "pusher" ? (
                              <div className="form-field">
                                <label>{isTh ? "แรงดัน (m/s)" : "Force (m/s)"}</label>
                                <input
                                  className="eng-input mono"
                                  type="number"
                                  step={0.1}
                                  min={0.1}
                                  value={b.pushForceMps}
                                  onChange={(e) =>
                                    replaceBlock({
                                      ...b,
                                      pushForceMps: Math.max(0.1, toNum(e.target.value, 1.0)),
                                    })
                                  }
                                />
                              </div>
                            ) : (
                              <div className="form-field">
                                <label>{isTh ? "ขนาดรอย(mm)" : "Mark (mm)"}</label>
                                <input
                                  className="eng-input mono"
                                  type="number"
                                  step={5}
                                  min={8}
                                  max={160}
                                  value={b.markSizeMm}
                                  onChange={(e) =>
                                    replaceBlock({
                                      ...b,
                                      markSizeMm: Math.max(8, toNum(e.target.value, 42)),
                                    })
                                  }
                                />
                              </div>
                            )}
                          </div>

                          {b.toolKind === "pusher" ? (
                            <div className="bhv-row">
                              <span>{isTh ? "ทิศทางผลัก" : "Push Axis"}</span>
                              <select
                                className="eng-select mono"
                                value={b.pushAxis}
                                onChange={(e) =>
                                  replaceBlock({ ...b, pushAxis: e.target.value as FlowAxis })
                                }
                              >
                                <option value="z+">+Z (Front)</option>
                                <option value="z-">-Z (Back)</option>
                                <option value="x+">+X (Right)</option>
                                <option value="x-">-X (Left)</option>
                              </select>
                            </div>
                          ) : (
                            <div className="bhv-row">
                              <span>{isTh ? "สีรอย/ลำแสง" : "Effect Color"}</span>
                              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                <input
                                  type="color"
                                  value={b.effectColor}
                                  onChange={(e) =>
                                    replaceBlock({ ...b, effectColor: e.target.value })
                                  }
                                  className="bhv-color-input"
                                />
                                <span className="mono" style={{ fontSize: 10 }}>
                                  {b.effectColor}
                                </span>
                              </div>
                            </div>
                          )}

                          <div className="bhv-row">
                            <span>{isTh ? "Tag สถานะ" : "Active Tag"}</span>
                            {renderTagSelect(
                              b.activeFeedbackTag,
                              (val) => replaceBlock({ ...b, activeFeedbackTag: val }),
                              isTh ? "-- เช่น LASER.FIRING --" : "-- Feedback Tag --"
                            )}
                          </div>
                        </>
                      )}

                      {/* 8. DESPAWNER / COLLECTOR BLOCK */}
                      {b.type === "despawner" && (
                        <>
                          <div className="bhv-row">
                            <span>{isTh ? "บวกยอดTag" : "Count Tag"}</span>
                            {renderTagSelect(
                              b.countTag,
                              (val) => replaceBlock({ ...b, countTag: val }),
                              isTh ? "-- ไม่นับลง Tag --" : "-- None --"
                            )}
                          </div>
                          <div className="bhv-row">
                            <span>{isTh ? "ส่งพัลส์Tag" : "Pulse Tag"}</span>
                            {renderTagSelect(
                              b.pulseTag,
                              (val) => replaceBlock({ ...b, pulseTag: val }),
                              isTh ? "-- ไม่ส่งพัลส์ --" : "-- None --"
                            )}
                          </div>
                          <div className="form-field">
                            <label>{isTh ? "ขนาดโซนเก็บ X / Y / Z (m)" : "Zone Size X / Y / Z (m)"}</label>
                            <div className="vec3-grid">
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.1}
                                value={b.rangeX}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeX: Math.max(0.1, toNum(e.target.value, 0.55)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.1}
                                value={b.rangeY}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeY: Math.max(0.1, toNum(e.target.value, 0.65)),
                                  })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                min={0.1}
                                value={b.rangeZ}
                                onChange={(e) =>
                                  replaceBlock({
                                    ...b,
                                    rangeZ: Math.max(0.1, toNum(e.target.value, 0.8)),
                                  })
                                }
                              />
                            </div>
                          </div>
                          <div className="form-field">
                            <label>{isTh ? "เยื้องศูนย์โซน Offset X / Y / Z (m)" : "Zone Offset X / Y / Z (m)"}</label>
                            <div className="vec3-grid">
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetX}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetX: toNum(e.target.value, 0) })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetY}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetY: toNum(e.target.value, 0.25) })
                                }
                              />
                              <input
                                className="eng-input mono"
                                type="number"
                                step={0.05}
                                value={b.offsetZ}
                                onChange={(e) =>
                                  replaceBlock({ ...b, offsetZ: toNum(e.target.value, 0) })
                                }
                              />
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <button
        className="eng-btn sm primary"
        style={{ width: "100%", marginTop: 6 }}
        onClick={() => setShowPicker((v) => !v)}
      >
        {showPicker
          ? isTh
            ? "ปิดรายการบล็อก"
            : "Close Block Picker"
          : isTh
          ? "+ เพิ่มบล็อกคำสั่งให้ชิ้นนี้"
          : "+ Add Behavior Block"}
      </button>

      {showPicker && (
        <div className="bhv-picker">
          {BEHAVIOR_ORDER.map((type) => {
            const meta = BEHAVIOR_META[type];
            return (
              <button
                key={type}
                className="bhv-picker-item"
                style={{ borderLeftColor: meta.color }}
                onClick={() => addBlock(type)}
              >
                <span style={{ fontWeight: 700, fontSize: 10.5 }}>
                  {isTh ? meta.labelTh : meta.labelEn}
                </span>
                <span style={{ fontSize: 9.5, color: "var(--text-muted)", lineHeight: 1.3 }}>
                  {isTh ? meta.shortTh : meta.shortEn}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
