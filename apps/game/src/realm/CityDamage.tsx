import { cityProjectName } from "@crownmere/simulation";
import type { RealmCityDamage } from "@crownmere/simulation";

type DamageSite = keyof RealmCityDamage;

function damageSiteName(cityId: string, site: DamageSite): string {
  switch (site) {
    case "keep": return "Цитадель";
    case "walls": return "Ворота и стены";
    case "port": return "Причалы";
    case "irrigation": return "Орошение";
    case "market": case "unique": return cityProjectName(cityId, { kind: site });
    default: return cityProjectName(cityId, { kind: "district", district: site });
  }
}

export function CityDamage({ cityId, damage, expanded = false }: {
  cityId: string; damage: RealmCityDamage; expanded?: boolean;
}) {
  const sites = Object.entries(damage) as [DamageSite, number][];
  if (!sites.length) return null;
  return <details className="city-damage" open={expanded || undefined}>
    <summary>Повреждения · {sites.length}</summary>
    <dl>{sites.map(([site, severity]) => <div key={site}>
      <dt>{damageSiteName(cityId, site)}</dt><dd>{Math.round(severity * 100)}%</dd>
    </div>)}</dl>
  </details>;
}
