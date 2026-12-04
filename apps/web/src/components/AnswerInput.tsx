import { useState, type ReactNode } from "react";
import type { Doc } from "@exetat/content";
import { RichDoc } from "./RichDoc";
import { t } from "../i18n";

export interface Item {
  versionId: string;
  type: string;
  stem: Doc;
  stimulus: Doc | null;
  points: number;
  config: Record<string, any>;
}

/** Options are labelled by on-screen position, so a shuffled item still reads A, B, C… */
export const LETTERS = "ABCDEFGH";

export const SUPPORTED = new Set(["single_choice", "multiple_response", "true_false", "numeric", "short_text", "cloze"]);

/** Renders the stem plus the right input for the item's type. Calls onChange with a response payload (or null if incomplete). */
export function AnswerInput({ item, disabled, onChange, marks }: {
  item: Item; disabled: boolean; onChange: (r: unknown | null) => void;
  /** After checking: per-option state for colouring. */
  marks?: Record<string, "right" | "wrong" | "missed">;
}) {
  const [choice, setChoice] = useState<string | null>(null);
  const [choices, setChoices] = useState<string[]>([]);
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("");
  const [blanks, setBlanks] = useState<Record<string, string>>({});

  const blankInput = (id: string): ReactNode => (
    <input className="blank-input" aria-label={id} disabled={disabled} value={blanks[id] ?? ""}
      onChange={(e) => { const b = { ...blanks, [id]: e.target.value }; setBlanks(b); onChange({ blanks: b }); }} />
  );

  const stem = (
    <>
      {item.stimulus && <RichDoc doc={item.stimulus} className="stimulus" />}
      <RichDoc doc={item.stem} blank={item.type === "cloze" ? blankInput : undefined} className="stem" />
    </>
  );

  const option = (o: { id: string; content: Doc }, kind: "radio" | "checkbox", index: number) => {
    const checked = kind === "radio" ? choice === o.id : choices.includes(o.id);
    return (
      <label key={o.id} className={`option ${checked ? "checked" : ""} ${marks?.[o.id] ?? ""}`}>
        <input type={kind} name={`q-${item.versionId}`} disabled={disabled} checked={checked}
          onChange={() => {
            if (kind === "radio") { setChoice(o.id); onChange({ choice: o.id }); }
            else { const c = checked ? choices.filter((x) => x !== o.id) : [...choices, o.id]; setChoices(c); onChange(c.length ? { choices: c } : null); }
          }} />
        <span className="option-id">{LETTERS[index]}</span>
        <RichDoc doc={o.content} className="option-body" />
      </label>
    );
  };

  let input: ReactNode;
  switch (item.type) {
    case "single_choice": input = <div className="options" role="radiogroup">{item.config.options.map((o: any, i: number) => option(o, "radio", i))}</div>; break;
    case "multiple_response": input = <div className="options">{item.config.options.map((o: any, i: number) => option(o, "checkbox", i))}</div>; break;
    case "true_false":
      input = (
        <div className="options tf" role="radiogroup">
          {(["true", "false"] as const).map((v) => (
            <label key={v} className={`option ${choice === v ? "checked" : ""} ${marks?.[v] ?? ""}`}>
              <input type="radio" name={`q-${item.versionId}`} disabled={disabled} checked={choice === v}
                onChange={() => { setChoice(v); onChange({ value: v === "true" }); }} />
              <span>{t(v === "true" ? "practice.true" : "practice.false")}</span>
            </label>
          ))}
        </div>);
      break;
    case "numeric": {
      const emit = (v: string, u: string) => onChange(v.trim() ? { value: v, ...(u.trim() ? { unit: u } : {}) } : null);
      input = (
        <div className="numeric">
          <label>{t("practice.value")}
            <input inputMode="decimal" autoComplete="off" disabled={disabled} value={value} onChange={(e) => { setValue(e.target.value); emit(e.target.value, unit); }} />
          </label>
          {item.config.unitExpected && (
            <label>{t("practice.unit")}
              <input autoComplete="off" autoCapitalize="none" disabled={disabled} value={unit} onChange={(e) => { setUnit(e.target.value); emit(value, e.target.value); }} />
            </label>)}
        </div>);
      break;
    }
    case "short_text":
      input = (
        <label className="numeric">{t("practice.answer")}
          <input autoComplete="off" disabled={disabled} value={value} onChange={(e) => { setValue(e.target.value); onChange(e.target.value.trim() ? { text: e.target.value } : null); }} />
        </label>);
      break;
    case "cloze": input = null; break;
    default: input = <p className="notice">{t("practice.unsupported")}</p>;
  }
  return <div className="question">{stem}{input}</div>;
}
