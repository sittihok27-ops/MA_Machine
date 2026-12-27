import { useState } from "react";
import {
  RULE_PRESETS,
  SCRIPT_SNIPPETS,
  VIRTUAL_SOURCES,
  type LogicRule,
  type RuleActionType,
  type RuleOperator,
} from "./logic";

export interface LogicTagOption {
  id: string;
  name: string;
  data_type: string;
  writable?: boolean;
}

interface LogicPanelProps {
  lang: "en" | "th";
  tags: LogicTagOption[];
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

const ACTION_OPTIONS: { id: RuleActionType; en: string; th: string }[] = [
  { id: "set_tag", en: "Write Tag Value", th: "เขียนค่าลง Tag (ส่งเข้า Monitor)" },
  { id: "pusher_push", en: "Extend Pusher", th: "สั่งกระบอกลมดีดออก" },
  { id: "stopper_block", en: "Raise Belt Stopper", th: "ยกสต็อปเปอร์กั้นกล่อง" },
  { id: "belt_halt", en: "Halt Conveyor Belt", th: "สั่งหยุดสายพานชั่วคราว" },
  { id: "laser_arm", en: "Arm / Enable Laser", th: "อนุญาตหัวเลเซอร์ยิง" },
  { id: "sim_pause", en: "Pause Simulation", th: "สั่งหยุดการจำลอง (Pause)" },
  { id: "sim_spawn", en: "Spawn +1 Workpiece", th: "ปล่อยชิ้นงานเพิ่ม +1 ชิ้น" },
];

export default function LogicPanel({
  lang,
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
  const [subMode, setSubMode] = useState<"rules" | "script">("rules");

  const firedSet = new Set(firedRuleIds);

  const addBlankRule = () => {
    const next: LogicRule = {
      id: `rule-${Date.now().toString(36).slice(-4)}`,
      name: lang === "th" ? `คำสั่งที่ ${rules.length + 1}` : `Rule ${rules.length + 1}`,
      enabled: true,
      whenSource: "SENS.PHOTO_1",
      whenOp: "==",
      whenValue: "1",
      doAction: "pusher_push",
      doTagId: "LASER.ENABLE",
      doTagValue: "1",
    };
    onChangeRules([...rules, next]);
  };

  const addPreset = (presetRule: Omit<LogicRule, "id">) => {
    const next: LogicRule = {
      ...presetRule,
      id: `rule-${Date.now().toString(36).slice(-4)}`,
    };
    onChangeRules([...rules, next]);
  };

  const updateRule = (id: string, patch: Partial<LogicRule>) => {
    onChangeRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChangeRules(rules.filter((r) => r.id !== id));
  };

  const getSourceType = (sourceId: string): string => {
    const foundTag = tags.find((t) => t.id === sourceId);
    if (foundTag) return foundTag.data_type;
    const foundVirt = VIRTUAL_SOURCES.find((v) => v.id === sourceId);
    return foundVirt ? foundVirt.data_type : "FLOAT";
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Toggle between Visual Block Rules & Code Script */}
      <div className="btn-pair">
        <button
          className={`eng-btn sm ${subMode === "rules" ? "primary" : ""}`}
          onClick={() => setSubMode("rules")}
        >
          {lang === "th" ? `บล็อกคำสั่ง (${rules.length})` : `Visual Rules (${rules.length})`}
        </button>
        <button
          className={`eng-btn sm ${subMode === "script" ? "primary" : ""}`}
          onClick={() => setSubMode("script")}
        >
          {lang === "th" ? "เขียนโค้ด (JS)" : "Code Script"}
        </button>
      </div>

      {subMode === "rules" ? (
        <>
          {/* Quick 1-click Presets */}
          <div className="coupling-box">
            <div className="coupling-head">
              <span>{lang === "th" ? "สูตรคำสั่งสำเร็จรูป (กดเพิ่มเลย)" : "Quick Rule Templates"}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {RULE_PRESETS.map((p, idx) => (
                <button
                  key={idx}
                  className="eng-btn sm"
                  style={{ justifyContent: "flex-start", fontSize: 10 }}
                  onClick={() => addPreset(p.rule)}
                >
                  + {lang === "th" ? p.labelTh : p.label}
                </button>
              ))}
            </div>
          </div>

          <button className="eng-btn sm primary" onClick={addBlankRule}>
            + {lang === "th" ? "สร้างคำสั่งเองใหม่" : "Add Custom Rule"}
          </button>

          {rules.length === 0 ? (
            <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", padding: "10px 4px" }}>
              {lang === "th"
                ? "ยังไม่มีคำสั่ง — กดเลือกสูตรสำเร็จรูปด้านบน หรือสร้างเงื่อนไข WHEN → DO เองได้เลย"
                : "No rules yet. Pick a template above or add a WHEN → DO rule."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {rules.map((rule) => {
                const srcType = getSourceType(rule.whenSource);
                const isBoolSrc = srcType === "BOOL";
                const isFired = firedSet.has(rule.id);
                const targetTag = tags.find((t) => t.id === rule.doTagId);
                const isBoolTarget = targetTag?.data_type === "BOOL";

                return (
                  <div
                    key={rule.id}
                    className={`rule-card ${isFired ? "fired" : ""} ${!rule.enabled ? "disabled" : ""}`}
                  >
                    <div className="rule-card-head">
                      <label className="form-checkbox-row" style={{ flex: 1, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                        />
                        <input
                          className="rule-name-input"
                          value={rule.name}
                          onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                        />
                      </label>
                      {isFired && <span className="rule-live-dot mono">ON</span>}
                      <button
                        className="pane-close-btn"
                        onClick={() => removeRule(rule.id)}
                        title="Delete Rule"
                      >
                        ×
                      </button>
                    </div>

                    {/* WHEN ROW */}
                    <div className="rule-row">
                      <span className="rule-badge when mono">WHEN</span>
                      <select
                        className="eng-select mono"
                        style={{ height: 22, fontSize: 10 }}
                        value={rule.whenSource}
                        onChange={(e) => {
                          const nextType = getSourceType(e.target.value);
                          updateRule(rule.id, {
                            whenSource: e.target.value,
                            whenOp: nextType === "BOOL" ? "==" : ">=",
                            whenValue: nextType === "BOOL" ? "1" : "1",
                          });
                        }}
                      >
                        <optgroup label="Live Tags & 3D Sensors">
                          {tags.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.id} ({t.data_type})
                            </option>
                          ))}
                        </optgroup>
                        <optgroup label="3D Simulation Counters">
                          {VIRTUAL_SOURCES.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    </div>

                    <div className="rule-cond-pair">
                      <select
                        className="eng-select mono"
                        style={{ height: 22, fontSize: 10 }}
                        value={rule.whenOp}
                        onChange={(e) =>
                          updateRule(rule.id, { whenOp: e.target.value as RuleOperator })
                        }
                      >
                        <option value="==">==</option>
                        <option value="!=">!=</option>
                        {!isBoolSrc && (
                          <>
                            <option value=">=">&gt;=</option>
                            <option value="<=">&lt;=</option>
                            <option value=">">&gt;</option>
                          </>
                        )}
                      </select>

                      {isBoolSrc ? (
                        <select
                          className="eng-select mono"
                          style={{ height: 22, fontSize: 10 }}
                          value={rule.whenValue}
                          onChange={(e) => updateRule(rule.id, { whenValue: e.target.value })}
                        >
                          <option value="1">ON (1)</option>
                          <option value="0">OFF (0)</option>
                        </select>
                      ) : (
                        <input
                          className="eng-input mono"
                          style={{ height: 22, fontSize: 10 }}
                          type="number"
                          value={rule.whenValue}
                          onChange={(e) => updateRule(rule.id, { whenValue: e.target.value })}
                        />
                      )}
                    </div>

                    {/* DO ROW */}
                    <div className="rule-row">
                      <span className="rule-badge do mono">DO</span>
                      <select
                        className="eng-select"
                        style={{ height: 22, fontSize: 10 }}
                        value={rule.doAction}
                        onChange={(e) =>
                          updateRule(rule.id, { doAction: e.target.value as RuleActionType })
                        }
                      >
                        {ACTION_OPTIONS.map((a) => (
                          <option key={a.id} value={a.id}>
                            {lang === "th" ? a.th : a.en}
                          </option>
                        ))}
                      </select>
                    </div>

                    {rule.doAction === "set_tag" && (
                      <div className="rule-cond-pair">
                        <select
                          className="eng-select mono"
                          style={{ height: 22, fontSize: 10 }}
                          value={rule.doTagId}
                          onChange={(e) => updateRule(rule.id, { doTagId: e.target.value })}
                        >
                          {tags.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.id}
                            </option>
                          ))}
                        </select>

                        {isBoolTarget ? (
                          <select
                            className="eng-select mono"
                            style={{ height: 22, fontSize: 10 }}
                            value={rule.doTagValue}
                            onChange={(e) => updateRule(rule.id, { doTagValue: e.target.value })}
                          >
                            <option value="1">ON (1)</option>
                            <option value="0">OFF (0)</option>
                          </select>
                        ) : (
                          <input
                            className="eng-input mono"
                            style={{ height: 22, fontSize: 10 }}
                            value={rule.doTagValue}
                            onChange={(e) => updateRule(rule.id, { doTagValue: e.target.value })}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* CUSTOM JS SCRIPT MODE */
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div className="coupling-box">
            <div className="coupling-head">
              <span>{lang === "th" ? "ตัวอย่างโค้ด (กดโหลดใส่ช่อง)" : "Example Scripts"}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {SCRIPT_SNIPPETS.map((s) => (
                <button
                  key={s.id}
                  className="eng-btn sm"
                  style={{ justifyContent: "space-between", fontSize: 10 }}
                  onClick={() => {
                    onChangeScriptCode(s.code);
                    onToggleScriptLoop(s.mode === "loop");
                  }}
                >
                  <span>{lang === "th" ? s.labelTh : s.label}</span>
                  <span className="mono" style={{ opacity: 0.7 }}>
                    {s.mode.toUpperCase()}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <textarea
            className="script-editor mono"
            spellCheck={false}
            value={scriptCode}
            onChange={(e) => onChangeScriptCode(e.target.value)}
            placeholder="// Write JS using api.getTag(), api.setPusher(), api.addPart()..."
          />

          <label className="form-checkbox-row" style={{ fontSize: 11 }}>
            <input
              type="checkbox"
              checked={scriptLoopEnabled}
              onChange={(e) => onToggleScriptLoop(e.target.checked)}
            />
            <span>
              {lang === "th"
                ? "รันโค้ดวนทุกเฟรมตอน SIMULATE"
                : "Run Script Every Frame in SIM"}
            </span>
          </label>

          <button className="eng-btn sm primary" onClick={onRunScriptOnce}>
            ▶ {lang === "th" ? "รันโค้ด 1 ครั้ง (Run Once)" : "Run Script Once"}
          </button>

          {scriptError && <div className="warn-badge mono">ERR: {scriptError}</div>}

          <div className="script-help mono">
            API: api.getTag(id), api.setTag(id, v), api.setPusher(bool), api.setStopper(bool),
            api.haltBelt(bool), api.spawnPart(), api.setPartTransform(name, [x,y,z], deg),
            api.addPart(type, name, [x,y,z], [sx,sy,sz])
          </div>
        </div>
      )}
    </div>
  );
}
