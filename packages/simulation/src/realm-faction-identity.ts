import { atlas } from './atlas';

type FactionIdentity = (typeof atlas.factions)[number];

const original = new Map(atlas.factions.map(faction => [faction.id, faction]));
const provinces = new Map(atlas.provinces.map(province => [Number(province.id.slice(1)), province]));
const communityIdFloor = 1000;
const originsPerProvince = 32;
const standards = ['#BA8770', '#8FBDAD', '#AC9BC5', '#C2AD69', '#85A4C1', '#A9BA78'];

export function realmUprisingIdentity(id: number) {
  const offset = id - communityIdFloor;
  if (!Number.isInteger(offset) || offset < originsPerProvince) return;
  const number = Math.floor(offset / originsPerProvince);
  const province = provinces.get(number);
  const ancestry = offset % originsPerProvince;
  if (!province || !original.has(ancestry)) return;
  return { province, ancestry, number };
}

export function realmCommunityId(cityId: string, nativeFaction: number): number {
  const origin = realmUprisingIdentity(nativeFaction)?.ancestry ?? nativeFaction;
  return communityIdFloor + Number(cityId.slice(1)) * originsPerProvince + origin;
}

export function realmFactionIdentity(id: number | null | undefined): FactionIdentity | undefined {
  if (id === null || id === undefined) return;
  const established = original.get(id);
  if (established) return established;
  const uprising = realmUprisingIdentity(id);
  if (!uprising) return;
  const { province, number } = uprising;
  return {
    id, name: `Община «${province.name}»`, banner: standards[number % standards.length],
    capital: province.id, startIfActive: [province.id],
  };
}
