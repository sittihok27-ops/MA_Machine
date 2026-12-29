import { useState } from "react";
import {
  SCRIPT_SNIPPETS,
  type CompareOp,
  type LogicRule,
  type RuleActionType,
  type TimerMode,
} from "./logic";

interface TagOption {
  id: string;
  data_type: string;
}

interface LogicPanelProps {
  lang?: "en" | "th";
  tags: TagOption[];
  rules: LogicRule[];
  firedRuleIds: string[];
  onChangeRules: (next: LogicRule[]) => void;
  scriptCode: string;
  onChangeScriptCode: (code: string) => void;
  scriptLoopEnabled: boolean;
  onToggleScriptLoop: (enabled: boolean) => void;
  scriptError: string | null;
  onRunScriptOnce: () => void;
}

export default function LogicPanel({
  lang = "en",
  tags,
  rules,
  firedRuleIds,
  onChangeRules,
  scriptCode,
  onChangeScriptCode,
  scriptLoopEnabled,
  onToggleScriptLoop,
  scriptError,
  onRunScriptOnce,
}: LogicPanelProps) {
  const [subTab, setSubTab] = useState<"rules" | "script">("rules");
  const isTh = lang === "th";

  const timerNames = rules
    .map((r) => (r.timerName || "").trim())
    .filter((n) => n.length > 0);

  const addRule = () => {
    const firstTag = tags[0]?.id ?? "X0";
    const next: LogicRule = {
      id: `rule-${Date.now().toString(36).slice(-4)}`,
      name: `Rule ${rules.length + 1}`,
      enabled: true,
      whenSource: firstTag,
      whenOp: "==",
      whenValue: "1",
      timerType: "NONE",
      timerName: `T${rules.length}`,
      delaySec: 3.0,
      doAction: "set_tag",
      doTagId: tags[1]?.id ?? firstTag,
      doTagValue: "1",
      autoResetTag: true,
    };
    onChangeRules([...rules, next]);
  };

  const addPlcTimerPreset = () => {
    const hasX0 = tags.some((t) => t.id === "X0");
    const hasM0 = tags.some((t) => t.id === "M0");
    const next: LogicRule = {
      id: `plc-ton-${Date.now().toString(36).slice(-4)}`,
      name: "X0 -> T0 (3s) -> M0",
      enabled: true,
      whenSource: hasX0 ? "X0" : tags[0]?.id ?? "X0",
      whenOp: "==",
      whenValue: "1",
      timerType: "TON",
      timerName: "T0",
      delaySec: 3.0,
      doAction: "set_tag",
      doTagId: hasM0 ? "M0" : tags[1]?.id ?? tags[0]?.id ?? "M0",
      doTagValue: "1",
      autoResetTag: true,
    };
    onChangeRules([...rules, next]);
  };

  const updateRule = (id: string, patch: Partial<LogicRule>) => {
    onChangeRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChangeRules(rules.filter((r) => r.id !== id));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="btn-pair">
        <button
          className={`eng-btn sm ${subTab === "rules" ? "primary" : ""}`}
          onClick={() => setSubTab("rules")}
        >
          {isTh ? `วงจรลอจิก & Timer (${rules.length})` : `PLC Rules & Timers (${rules.length})`}
        </button>
        <button
          className={`eng-btn sm ${subTab === "script" ? "primary" : ""}`}
          onClick={() => setSubTab("script")}
        >
          {isTh ? "โค้ด JS Script" : "JS Script"}
        </button>
      </div>

      {subTab === "rules" ? (
        <>
          <div className="btn-pair">
            <button className="eng-btn sm primary" onClick={addRule}>
              + {isTh ? "เพิ่มบรรทัดคำสั่ง" : "Add Rule"}
            </button>
            <button
              className="eng-btn sm"
              onClick={addPlcTimerPreset}
              title="Add X0 -> TON T0 (3s) -> M0"
            >
              + X0 → T0(3s) → M0
            </button>
          </div>

          {rules.length === 0 ? (
            <div className="bhv-empty">
              {isTh
                ? "ยังไม่มีวงจรลอจิก — กดปุ่ม '+ X0 → T0(3s) → M0' เพื่อสร้างวงจรหน่วงเวลา PLC ได้ทันที"
                : "No logic rules yet. Click '+ X0 → T0(3s) → M0' to add a PLC Timer rung."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {rules.map((rule) => {
                const isFired = firedRuleIds.includes(rule.id);
                const tMode: TimerMode = rule.timerType ?? "NONE";
                return (
                  <div
                    key={rule.id}
                    className="bhv-card"
                    style={{
                      borderLeftColor: isFired
                        ? "#22c55e"
                        : tMode !== "NONE"
                        ? "#f59e0b"
                        : "var(--accent)",
                      opacity: rule.enabled ? 1 : 0.5,
                    }}
                  >
                    <div className="bhv-head">
                      <div className="bhv-head-left" style={{ flex: 1 }}>
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                        />
                        <input
                          className="eng-input"
                          style={{ height: 20, fontSize: 10.5, fontWeight: 700 }}
                          value={rule.name}
                          onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                        />
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        {isFired && (
                          <span
                            className="mono"
                            style={{
                              fontSize: 9,
                              fontWeight: 800,
                              color: "#22c55e",
                            }}
                          >
                            ON
                          </span>
                        )}
                        <button
                          className="bhv-mini-act danger"
                          onClick={() => removeRule(rule.id)}
                          title="Delete Rule"
                        >
                          ×
                        </button>
                      </div>
                    </div>

                    <div className="bhv-body">
                      {/* WHEN CONDITION */}
                      <div className="bhv-row">
                        <span className="mono" style={{ fontWeight: 700, color: "#60a5fa" }}>
                          WHEN
                        </span>
                        <select
                          className="eng-select mono"
                          value={rule.whenSource}
                          onChange={(e) => updateRule(rule.id, { whenSource: e.target.value })}
                        >
                          <option value="">-- Select Source --</option>
                          {tags.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.id} ({t.data_type})
                            </option>
                          ))}
                          {timerNames.map((tn) => (
                            <option key={`tmr-${tn}`} value={tn}>
                              TIMER: {tn} (DONE)
                            </option>
                          ))}
                          <option value="SIM.SPAWNED">SIM.SPAWNED</option>
                          <option value="SIM.MARKED">SIM.MARKED</option>
                          <option value="SIM.DONE">SIM.DONE</option>
                        </select>
                      </div>

                      <div className="bhv-grid-2">
                        <select
                          className="eng-select mono"
                          value={rule.whenOp}
                          onChange={(e) =>
                            updateRule(rule.id, { whenOp: e.target.value as CompareOp })
                          }
                        >
                          <option value="==">==</option>
                          <option value="!=">!=</option>
                          <option value=">">&gt;</option>
                          <option value=">=">&gt;=</option>
                          <option value="<">&lt;</option>
                          <option value="<=">&lt;=</option>
                        </select>
                        <input
                          className="eng-input mono"
                          placeholder="1 / 0 / 75"
                          value={rule.whenValue}
                          onChange={(e) => updateRule(rule.id, { whenValue: e.target.value })}
                        />
                      </div>

                      {/* PLC TIMER BLOCK (TON / TOF) */}
                      <div className="bhv-divider" />
                      <div className="bhv-row">
                        <span className="mono" style={{ fontWeight: 700, color: "#f59e0b" }}>
                          TIMER
                        </span>
                        <select
                          className="eng-select mono"
                          value={tMode}
                          onChange={(e) =>
                            updateRule(rule.id, { timerType: e.target.value as TimerMode })
                          }
                        >
                          <option value="NONE">
                            {isTh ? "ไม่หน่วงเวลา (ทันที)" : "None (Instant)"}
                          </option>
                          <option value="TON">
                            {isTh ? "TON (หน่วงเวลาเปิด)" : "TON (On-Delay)"}
                          </option>
                          <option value="TOF">
                            {isTh ? "TOF (หน่วงเวลาปิด)" : "TOF (Off-Delay)"}
                          </option>
                        </select>
                      </div>

                      {tMode !== "NONE" && (
                        <div className="bhv-grid-2">
                          <div className="form-field">
                            <label>{isTh ? "ชื่อ Timer" : "Timer ID"}</label>
                            <input
                              className="eng-input mono"
                              placeholder="T0"
                              value={rule.timerName ?? "T0"}
                              onChange={(e) =>
                                updateRule(rule.id, { timerName: e.target.value.toUpperCase() })
                              }
                            />
                          </div>
                          <div className="form-field">
                            <label>{isTh ? "เวลา (วินาที)" : "Delay (sec)"}</label>
                            <input
                              className="eng-input mono"
                              type="number"
                              step={0.5}
                              min={0.1}
                              max={300}
                              value={rule.delaySec ?? 3}
                              onChange={(e) =>
                                updateRule(rule.id, {
                                  delaySec: Math.max(0.1, Number(e.target.value) || 0.1),
                                })
                              }
                            />
                          </div>
                        </div>
                      )}

                      {/* DO ACTION */}
                      <div className="bhv-divider" />
                      <div className="bhv-row">
                        <span className="mono" style={{ fontWeight: 700, color: "#4ade80" }}>
                          DO
                        </span>
                        <select
                          className="eng-select"
                          value={rule.doAction}
                          onChange={(e) =>
                            updateRule(rule.id, { doAction: e.target.value as RuleActionType })
                          }
                        >
                          <option value="set_tag">{isTh ? "เขียนค่าลง Tag (Set Tag)" : "Write Value to Tag"}</option>
                          <option value="belt_halt">{isTh ? "สั่งหยุดสายพาน" : "Halt Belt"}</option>
                          <option value="pusher_push">{isTh ? "ยืดกระบอกลม (Pusher)" : "Extend Pusher"}</option>
                          <option value="stopper_block">{isTh ? "ยกสต็อปเปอร์กั้น" : "Raise Stopper"}</option>
                          <option value="laser_arm">{isTh ? "เปิดยิงเลเซอร์" : "Arm Laser"}</option>
                          <option value="sim_spawn">{isTh ? "ปล่อยชิ้นงาน +1" : "Spawn Part +1"}</option>
                          <option value="sim_pause">{isTh ? "หยุดจำลองชั่วคราว" : "Pause Simulation"}</option>
                        </select>
                      </div>

                      {rule.doAction === "set_tag" && (
                        <>
                          <div className="bhv-grid-2">
                            <select
                              className="eng-select mono"
                              value={rule.doTagId}
                              onChange={(e) => updateRule(rule.id, { doTagId: e.target.value })}
                            >
                              <option value="">-- Target Tag --</option>
                              {tags.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.id}
                                </option>
                              ))}
                            </select>
                            <input
                              className="eng-input mono"
                              placeholder="1 / 0"
                              value={rule.doTagValue}
                              onChange={(e) => updateRule(rule.id, { doTagValue: e.target.value })}
                            />
                          </div>
                          <label className="form-checkbox-row" style={{ fontSize: 10 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(rule.autoResetTag)}
                              onChange={(e) =>
                                updateRule(rule.id, { autoResetTag: e.target.checked })
                              }
                            />
                            <span>
                              {isTh
                                ? "ตัดเป็น OFF (0) อัตโนมัติเมื่อเงื่อนไข/Timer ดับ"
                                : "Auto reset Tag to 0 when condition/timer drops"}
                            </span>
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {SCRIPT_SNIPPETS.map((sn) => (
              <button
                key={sn.id}
                className="eng-btn sm"
                onClick={() => onChangeScriptCode(sn.code)}
              >
                {sn.label}
              </button>
            ))}
          </div>

          <textarea
            className="eng-input mono"
            style={{ minHeight: 160, fontSize: 10.5, padding: 6, resize: "vertical" }}
            value={scriptCode}
            onChange={(e) => onChangeScriptCode(e.target.value)}
          />

          {scriptError && <div className="form-error mono">{scriptError}</div>}

          <div className="btn-pair">
            <button className="eng-btn sm primary" onClick={onRunScriptOnce}>
              {isTh ? "รันโค้ด 1 ครั้ง" : "Run Once"}
            </button>
            <button
              className={`eng-btn sm ${scriptLoopEnabled ? "run-active" : ""}`}
              onClick={() => onToggleScriptLoop(!scriptLoopEnabled)}
            >
              {scriptLoopEnabled
                ? isTh
                  ? "ลูปทำงาน: ON"
                  : "Loop: ON"
                : isTh
                ? "ลูปทำงาน: OFF"
                : "Loop: OFF"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
