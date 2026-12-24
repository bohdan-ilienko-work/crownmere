import { useEffect, useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { atlas, realmFactionIdentity } from "@crownmere/simulation";
import { factionSign } from "../faction-visuals";
import toadWarlord from "../assets/toad-warlord.webp";
import { Icon } from "../icons";
import { languages, setLanguage, useLanguage, type Language } from "../locales/language";
import type { Settings } from "./settings";

export function factionById(id: number | null | undefined) {
  return realmFactionIdentity(id);
}
export const factionName = (id: number | null | undefined) => factionById(id)?.name ?? "Neutral";
export const factionColor = (id: number | null | undefined) => factionById(id)?.banner ?? "#C1BEAE";
export const provinceName = (id: string | null | undefined) => atlas.provinces.find((province) => province.id === id)?.name ?? "In the field";

export function Crest({ id, size = "normal" }: { id: number | null; size?: "normal" | "large" }) {
  return <span className={`crest crest-${size}`} style={{ "--banner": factionColor(id) } as React.CSSProperties} aria-hidden="true">
    {factionSign(id ?? 0)}
  </span>;
}

export function GulkaPortrait({ className = "", decorative = false }: { className?: string; decorative?: boolean }) {
  return <img className={`gulka-portrait ${className}`} src={toadWarlord} width={360} height={360}
    alt={decorative ? "" : "Gulka, Toad general"} draggable={false} />;
}

export function Button({ primary, className = "", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" className={`action realm-button ${primary ? "primary" : ""} ${className}`} {...props}>{children}</button>;
}

export function Dialog({ title, children, onClose, wide, compact, blocked, footer, headerActions, heading, className = "" }: {
  title: string; children: ReactNode; onClose?: () => void; wide?: boolean; compact?: boolean; blocked?: boolean;
  footer?: ReactNode; headerActions?: ReactNode; heading?: ReactNode; className?: string;
}) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={element} className={`realm-dialog ${wide ? "realm-dialog-wide" : ""} ${compact ? "realm-dialog-compact" : ""} ${className}`} aria-label={title}
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (!blocked) onClose?.();
    }}
    onClick={(event) => { if (!blocked && event.target === event.currentTarget) onClose?.(); }}>
    <div className="dialog-card realm-dialog-card">
      <header className="realm-dialog-header">
        {heading ?? <h2>{title}</h2>}
        {headerActions && <div className="realm-dialog-header-actions">{headerActions}</div>}
        {!blocked && onClose && <button className="icon-button" title={"Close"} aria-label={"Close"} onClick={onClose}><Icon name="close" /></button>}
      </header>
      <div className="realm-dialog-body">{children}</div>
      {footer && <footer className="realm-dialog-footer">{footer}</footer>}
    </div>
  </dialog>;
}

const labels = {
  music: "Music", ambience: "Ambient sounds", effects: "Sound effects", vibration: "Vibration",
  largeText: "Large text", reducedMotion: "Reduce motion", highQuality: "High quality (60 FPS)",
} satisfies Record<keyof Settings, string>;

export function Preferences({ settings, toggle }: { settings: Settings; toggle: (key: keyof Settings) => void }) {
  const language = useLanguage();
  const options = Object.entries(languages) as [Language, string][];
  return <div className="realm-options">
    <div className="realm-setting realm-language" role="group" aria-label={"Language"}>
      <span>Language</span>
      <div>{options.map(([id, name]) => <Button key={id} lang={id} aria-pressed={language === id} onClick={() => setLanguage(id)}>
        <span translate="no">{name}</span>
      </Button>)}</div>
    </div>
    {(Object.keys(labels) as Array<keyof Settings>).map((key) =>
    <label key={key} className="realm-setting">
      <span>{labels[key]}</span>
      <input type="checkbox" checked={settings[key]} onChange={() => toggle(key)} />
    </label>)}
  </div>;
}
