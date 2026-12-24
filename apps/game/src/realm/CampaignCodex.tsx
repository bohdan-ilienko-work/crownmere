import { useId, useMemo, useRef, useState } from "react";
import type { atlas as baseAtlas, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { useLanguage, type Language } from "../locales/language";
import { translate } from "../locales/messages";
import { CampaignArtwork } from "./CampaignArtwork";
import { codexIllustration } from "./campaign-codex-art";
import { campaignCodexArticles } from "./campaign-codex-data";
import { codexSections } from "./campaign-codex-types";
import type { CodexArticle, CodexSection } from "./campaign-codex-types";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { CodexProvinceArt } from "./CodexProvinceArt";
import { Button, Dialog } from "./ui";
import { UnitPortrait } from "./UnitPortrait";
import "./campaign-codex.css";

type Atlas = typeof baseAtlas;
const sections = Object.entries(codexSections) as [CodexSection, string][];
type Province = Atlas["provinces"][number];

function searchForm(value: string) {
  return value.toLocaleLowerCase("ru").replaceAll("\u0451", "\u0435").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function searchText(article: CodexArticle, language: Language) {
  const fragments = [
    article.title, codexSections[article.section], article.summary,
    ...(article.keywords ?? []), ...(article.paragraphs ?? []),
    ...(article.facts ?? []).flatMap(({ label, value }) => [label, value]),
    ...(article.choices ?? []).flatMap(({ title, text }) => [title, text]),
  ];
  return searchForm([...fragments, ...fragments.flatMap((text) => [translate(text, language), translate(text, "ru")])].join(" "));
}

function CodexIllustration({ article, player, province }: { article: CodexArticle; player: number; province?: Province }) {
  const [expanded, setExpanded] = useState(false);
  const { art } = article;
  const faction = art && "faction" in art ? art.faction ?? player : player;
  const illustration = codexIllustration(article);
  const picture = province ? <CodexProvinceArt province={province} />
    : art && "unit" in art ? <span className="codex-unit-art">
      <UnitPortrait kind={art.unit} faction={faction} commander={art.unit === "guard" ? "Guard" : undefined} />
    </span>
    : "src" in illustration ? <img className="campaign-artwork campaign-artwork-full" src={illustration.src} alt="" decoding="async" draggable={false} />
    : <CampaignArtwork scene={illustration.scene} faction={faction} variant="full" />;
  return <>
    <button type="button" className="codex-illustration" data-codex-art={article.id}
      aria-label={"Enlarge illustration"} onClick={() => setExpanded(true)}>
      {picture}
      <span className="codex-art-zoom" aria-hidden="true"><Icon name="inspect" /></span>
    </button>
    {expanded && <Dialog title={`Illustration · ${article.title}`} wide onClose={() => setExpanded(false)}>
      <div className="codex-art-expanded">{picture}</div>
    </Dialog>}
  </>;
}

function CodexEntry({ article, articles, player, province, open }: {
  article: CodexArticle; articles: ReadonlyMap<string, CodexArticle>; player: number; province?: Province; open: (id: string) => void;
}) {
  const { art, facts, choices, paragraphs, related } = article;
  const links = [...new Set(related)].flatMap((id) => {
    const item = articles.get(id);
    return item && id !== article.id ? [item] : [];
  });
  return <article className="codex-entry">
    <header>
      {art && article.section === "factions" && "faction" in art && <div className="codex-entry-portrait" aria-hidden="true">
        <EnvoyPortrait id={art.faction ?? player} />
      </div>}
      <div><p>{codexSections[article.section]}</p><h3>{article.title}</h3></div>
    </header>
    <CodexIllustration article={article} player={player} province={province} />
    <p className="codex-entry-summary">{article.summary}</p>
    {facts && facts.length > 0 && <dl className="codex-facts">{facts.map(({ label, value }, i) =>
      <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {paragraphs?.map((text, i) => <p key={i}>{text}</p>)}
    {choices && choices.length > 0 && <dl className="codex-choices">{choices.map(({ title, text }, i) =>
      <div key={i}><dt>{title}</dt><dd>{text}</dd></div>)}</dl>}
    {links.length > 0 && <nav className="codex-related" aria-label={"Related articles"}>
      {links.map((item) => <Button key={item.id} onClick={() => open(item.id)}>{item.title}<Icon name="arrow" /></Button>)}
    </nav>}
  </article>;
}

export function CampaignCodex({ atlas, realm, player = realm?.player ?? 1, close, initialArticle, openTraining }: {
  atlas: Atlas; realm?: Pick<RealmState, "factions" | "player">; player?: number; close: () => void;
  initialArticle?: string; openTraining?: () => void;
}) {
  const language = useLanguage();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initialArticle);
  const [trail, setTrail] = useState<string[]>([]);
  const [openedSection, setOpenedSection] = useState<CodexSection | null>();
  const indexPanel = useRef<HTMLDivElement>(null);
  const articlePanel = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const contentsId = useId();
  const factions = realm?.factions;
  const articles = useMemo(() => campaignCodexArticles(atlas, factions ? { factions } : undefined), [atlas, factions]);
  const byId = useMemo(() => new Map(articles.map((article) => [article.id, article])), [articles]);
  const indexed = useMemo(() => articles.map((article) => ({ article, text: searchText(article, language) })), [articles, language]);
  const current = selected ? byId.get(selected) : undefined;
  const provinceId = current?.art && "province" in current.art ? current.art.province : undefined;
  const province = provinceId ? atlas.provinces.find(item => item.id === provinceId) : undefined;
  const visibleSection = openedSection === undefined ? current?.section : openedSection;
  const needle = searchForm(query);
  const terms = needle.split(" ").filter(Boolean);
  const matching = terms.length ? indexed.filter(({ text }) => terms.every((term) => text.includes(term)))
    .map(({ article }) => article) : articles;

  function showArticle(id: string) {
    const article = byId.get(id);
    if (!article || id === selected) return;
    setOpenedSection(article.section);
    setSelected(id);
    requestAnimationFrame(() => {
      if (!articlePanel.current) return;
      articlePanel.current.scrollTop = 0;
      articlePanel.current.focus({ preventScroll: true });
    });
  }

  function showIndex() {
    setSelected(undefined);
    setTrail([]);
    requestAnimationFrame(() => indexPanel.current?.focus({ preventScroll: true }));
  }

  function back() {
    const previous = trail.at(-1);
    if (!previous) { showIndex(); return; }
    setTrail(trail.slice(0, -1));
    showArticle(previous);
  }

  function submitSearch() {
    searchInput.current?.blur();
    if (!needle) return;
    const direct = matching.find(({ id, title, keywords }) => searchForm(title) === needle
      || searchForm(id).split(" ").at(-1) === needle
      || keywords?.some((word) => searchForm(word) === needle));
    const article = direct ?? (matching.length === 1 ? matching[0] : undefined);
    if (article) {
      setTrail([]);
      showArticle(article.id);
    }
  }

  return <Dialog title={"Campaign Codex"} onClose={close} wide>
    <div className="campaign-codex" data-reading={current !== undefined || undefined}>
      <div className="codex-index" ref={indexPanel} tabIndex={-1}>
        <form className="codex-search" data-has-query={query !== "" || undefined} onSubmit={(event) => {
          event.preventDefault();
          submitSearch();
        }}>
          <label><Icon name="inspect" /><input ref={searchInput} value={query} type="search" autoComplete="off" enterKeyHint="search"
            aria-label={"Search the codex"} aria-controls={contentsId} placeholder={"Search the codex"}
            onChange={(event) => setQuery(event.target.value)} /></label>
          {query && <Button aria-label={"Clear search"} onClick={() => setQuery("")}><Icon name="close" /></Button>}
          <button type="submit" className="action realm-button codex-find">Find</button>
        </form>
        <nav className="codex-sections" id={contentsId} aria-label={"Codex articles"}>
          {openTraining && !terms.length && <Button className="codex-training" onClick={openTraining}>
            <Icon name="guard" /> Training
          </Button>}
          {terms.length > 0 && <p className="codex-results" role="status">Matches {matching.length}</p>}
          {sections.map(([key, title]) => {
            const items = matching.filter(({ section }) => section === key);
            const expanded = terms.length > 0 || visibleSection === key;
            const listId = `${contentsId}-${key}`;
            return items.length > 0 && <section key={key} aria-label={title}>
              <h3>{terms.length > 0 ? title : <button type="button" aria-expanded={expanded} aria-controls={listId}
                onClick={() => setOpenedSection(expanded ? null : key)}>
                <span>{title}</span><small>{items.length}</small><Icon name="arrow" />
              </button>}</h3>
              <ul id={listId} hidden={!expanded}>{items.map((article) => <li key={article.id}>
                <button type="button" aria-current={article.id === current?.id ? "page" : undefined} onClick={() => {
                  setTrail([]);
                  showArticle(article.id);
                }}><span>{article.title}</span><Icon name="arrow" /></button>
              </li>)}</ul>
            </section>;
          })}
        </nav>
      </div>
      <div className="codex-reading-pane" ref={articlePanel} tabIndex={-1}>
        {current ? <>
          <div className="codex-article-nav">
            <Button onClick={back}><Icon name="back" />{trail.length ? "Back" : "Back to contents"}</Button>
            {trail.length > 0 && <Button onClick={showIndex}>Contents</Button>}
          </div>
          <CodexEntry key={current.id} article={current} articles={byId} player={player} province={province} open={(id) => {
            setTrail([...trail, current.id]);
            showArticle(id);
          }} />
        </> : <div className="codex-intro">
          <CampaignArtwork scene="kingdom" faction={player} variant="full" />
          <h3>Contents</h3>
          <p>Open an article from the contents. Search covers titles and descriptions in every section.</p>
        </div>}
      </div>
    </div>
  </Dialog>;
}
