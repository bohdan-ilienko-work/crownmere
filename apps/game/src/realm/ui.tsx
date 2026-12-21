import { useEffect, useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { atlas, realmFactionIdentity, realmFoundingCommanders, realmUprisingIdentity } from "@crownmere/simulation";
import { factionSign } from "../faction-visuals";
import toadWarlord from "../assets/toad-warlord.webp";
import { Icon } from "../icons";
import type { Settings } from "./settings";

export const theme = {
  1: { sign: "◒", ability: "Перекличка", trait: "Четыре очка морали при первом падении до 50.", general: "Гулка", admiral: "Буркун" },
  2: { sign: "⌄", ability: "Речная почта", trait: "Открытый рейс снимает сведения о флотах вдоль торгового пути.", general: "Багрец", admiral: "Искра" },
  3: { sign: "⊤", ability: "Дежурная артель", trait: "Артель поглощает первые восемь потерь выбранного гарнизона.", general: "Клёпа", admiral: "Сруб" },
  4: { sign: "◩", ability: "Высокий дозор", trait: "Армия видит на шесть шагов дальше.", general: "Сивер", admiral: "Вея" },
  5: { sign: "◎", ability: "Пёстрый гребень", trait: "Чужим армиям труднее заметить Тритонов в зарослях.", general: "Завиток", admiral: "Ряска" },
  6: { sign: "≈", ability: "Мелкая вода", trait: "В бою суда быстрее проходят мели.", general: "Ласка", admiral: "Плут" },
  7: { sign: "⋔", ability: "Северная марка", trait: "Камышники держат западные лесные дороги и Вересковый порт.", general: "Шорох", admiral: "Осок" },
  8: { sign: "⋀", ability: "Над Серым морем", trait: "Косари основали свой дом на северных скалах Восточного материка.", general: "Долгоклюв", admiral: "Отмель" },
  9: { sign: "≋", ability: "Кедровый остров", trait: "Островники обосновались в Кедровой гавани на пересечении морских путей.", general: "Речегон", admiral: "Волнорез" },
};

export function factionById(id: number | null | undefined) {
  return realmFactionIdentity(id);
}
export function factionTheme(id: number) {
  const display = theme[id as keyof typeof theme];
  if (display) return display;
  const names = realmFoundingCommanders(id);
  const capital = factionById(id)?.capital;
  return { sign: factionSign(id), ability: realmUprisingIdentity(id) ? "Независимая община" : "Старт с одной провинции", trait: capital ? provinceName(capital) : "",
    general: names?.general ?? "Полководец", admiral: names?.admiral ?? "Адмирал" };
}

export const factionName = (id: number | null | undefined) => factionById(id)?.name ?? "Нейтралы";
export const factionColor = (id: number | null | undefined) => factionById(id)?.banner ?? "#C1BEAE";
export const provinceName = (id: string | null | undefined) => atlas.provinces.find((province) => province.id === id)?.name ?? "В поле";

export function Crest({ id, size = "normal" }: { id: number | null; size?: "normal" | "large" }) {
  return <span className={`crest crest-${size}`} style={{ "--banner": factionColor(id) } as React.CSSProperties} aria-hidden="true">
    {factionSign(id ?? 0)}
  </span>;
}

export function GulkaPortrait({ className = "", decorative = false }: { className?: string; decorative?: boolean }) {
  return <img className={`gulka-portrait ${className}`} src={toadWarlord} width={360} height={360}
    alt={decorative ? "" : "Гулка, полководец Жаб"} draggable={false} />;
}

export function Button({ primary, className = "", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" className={`action realm-button ${primary ? "primary" : ""} ${className}`} {...props}>{children}</button>;
}

export function Dialog({ title, children, onClose, wide, compact, blocked, footer, headerActions }: {
  title: string; children: ReactNode; onClose?: () => void; wide?: boolean; compact?: boolean; blocked?: boolean;
  footer?: ReactNode; headerActions?: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={element} className={`realm-dialog ${wide ? "realm-dialog-wide" : ""} ${compact ? "realm-dialog-compact" : ""}`} aria-label={title}
    onCancel={(event) => { event.preventDefault(); if (!blocked) onClose?.(); }}
    onClick={(event) => { if (!blocked && event.target === event.currentTarget) onClose?.(); }}>
    <div className="dialog-card realm-dialog-card">
      <header className="realm-dialog-header">
        <h2>{title}</h2>
        {headerActions && <div className="realm-dialog-header-actions">{headerActions}</div>}
        {!blocked && onClose && <button className="icon-button" title="Закрыть" aria-label="Закрыть" onClick={onClose}><Icon name="close" /></button>}
      </header>
      <div className="realm-dialog-body">{children}</div>
      {footer && <footer className="realm-dialog-footer">{footer}</footer>}
    </div>
  </dialog>;
}

const labels = {
  music: "Музыка", ambience: "Окружение", effects: "Игровые сигналы", vibration: "Вибрация",
  largeText: "Крупный текст", reducedMotion: "Сокращённая анимация", highQuality: "Повышенное качество (60 кадр/с)",
} satisfies Record<keyof Settings, string>;

export function Preferences({ settings, toggle }: { settings: Settings; toggle: (key: keyof Settings) => void }) {
  return <div className="realm-options">{(Object.keys(labels) as Array<keyof Settings>).map((key) =>
    <label key={key} className="realm-setting">
      <span>{labels[key]}</span>
      <input type="checkbox" checked={settings[key]} onChange={() => toggle(key)} />
    </label>)}</div>;
}
