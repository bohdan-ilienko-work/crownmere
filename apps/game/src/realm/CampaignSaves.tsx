import { Icon } from "../icons";
import { useLanguage, type Language } from "../locales/language";
import type { CampaignSaveSummary } from "./checkpoints";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Dialog, factionColor, factionName } from "./ui";
import "./campaign-saves.css";

const formats = new Map<string, Intl.DateTimeFormat>();

function saveDate(language: Language, precise: boolean) {
  const key = `${language}/${precise}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: precise ? "medium" : "short" });
    formats.set(key, format);
  }
  return format;
}

export function SaveDate({ time, precise = false }: { time: number; precise?: boolean }) {
  const language = useLanguage();
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return <span>Дата неизвестна</span>;
  return <time dateTime={date.toISOString()}>{saveDate(language, precise).format(date)}</time>;
}

function groupByCampaign(saves: readonly CampaignSaveSummary[]) {
  const groups = new Map<string, CampaignSaveSummary[]>();
  const ordered = [...saves].sort((a, b) => b.time - a.time);
  for (const save of ordered) {
    const group = groups.get(save.campaignId);
    if (group) group.push(save);
    else groups.set(save.campaignId, [save]);
  }
  return [...groups.values()];
}

export function CampaignSaves({ saves, loading, issue, load, close }: {
  saves: readonly CampaignSaveSummary[];
  loading: string | null;
  issue: string | null;
  load: (saveId: string) => void;
  close: () => void;
}) {
  return <Dialog title="Сохранения" onClose={close} wide>
    <div className="campaign-save-library" aria-busy={loading !== null}>
      {issue && <p className="campaign-save-message" role="status">{issue}</p>}
      {saves.length ? groupByCampaign(saves).map(([campaign, ...otherSaves], index) => (
        <details key={campaign.campaignId} className="campaign-save-group" open={index === 0}
          style={{ "--save-accent": factionColor(campaign.player) } as React.CSSProperties}>
          <summary>
            <EnvoyPortrait id={campaign.player} className="campaign-save-portrait" />
            <span className="campaign-save-group-title">
              <strong>{campaign.name}</strong>
              <small>{factionName(campaign.player)} · Начало <SaveDate time={campaign.startedAt} /></small>
            </span>
            <Icon name="arrow" className="campaign-save-expander" />
          </summary>
          <ul>
            {[campaign, ...otherSaves].map((save) => <li key={save.id}>
              <Button className="campaign-save-record" disabled={loading !== null} onClick={() => load(save.id)}>
                <Icon name={save.kind === "auto" ? "flag" : "book"} />
                <span>
                  <strong>{loading === save.id ? "Загрузка…" : save.label ?? (save.kind === "auto" ? "Автосохранение" : "Ручное сохранение")}</strong>
                  <small>{save.label && "Ручное сохранение · "}Раунд {save.round} · Провинций {save.cities}</small>
                </span>
                <SaveDate time={save.time} precise />
                <Icon name="arrow" className="campaign-save-record-arrow" />
              </Button>
            </li>)}
          </ul>
        </details>
      )) : <p className="campaign-save-empty">Сохранений пока нет. Здесь появятся автосохранения и записи, сделанные вручную в меню паузы.</p>}
    </div>
  </Dialog>;
}
