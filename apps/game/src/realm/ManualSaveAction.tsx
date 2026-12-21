import { useState } from "react";
import { Icon } from "../icons";
import { Button } from "./ui";
import "./manual-save.css";

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function ManualSaveAction({ save }: { save: () => Promise<boolean> }) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const saving = status === "saving";

  async function saveNow() {
    if (saving) return;
    setStatus("saving");
    try {
      setStatus(await save() ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  }

  return <div className="manual-save-action">
    <Button disabled={saving} onClick={() => { void saveNow(); }}>
      <Icon name={status === "saved" ? "check" : "book"} /> Сохранить
    </Button>
    <span className="manual-save-status" data-status={status} role="status">
      {saving ? "Запись сохранения…" : status === "saved" ? "Ручное сохранение создано."
        : status === "error" ? "Не удалось сохранить. Попробуйте ещё раз." : ""}
    </span>
  </div>;
}
