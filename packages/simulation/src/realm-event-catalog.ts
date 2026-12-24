import { commodityNames } from './realm-development';
import type { ProvinceCommodity } from './realm-development';

export type RealmProvinceEffectKind = 'gold' | 'reserves' | 'supplies' | 'growth' | 'garrison' | 'gate' | 'dock'
  | 'income' | 'harvest' | 'production' | 'food-upkeep' | 'growth-rate' | 'garrison-recovery' | 'gate-repair'
  | 'infantry-drill' | 'archery-drill' | 'cavalry-drill'
  | 'army-movement' | 'fleet-movement' | 'construction-speed' | 'construction-discount';

export interface RealmProvinceEffect {
  kind: RealmProvinceEffectKind;
  amount: number;
  label: string;
  commodity?: ProvinceCommodity;
}

type ProvinceEventSite = 'any' | 'coast' | 'inland' | 'city' | 'siege' | ProvinceCommodity;

export interface RealmProvinceEventDefinition {
  kind: string;
  title: string;
  description: string;
  site: ProvinceEventSite;
  effects: readonly RealmProvinceEffect[];
  turns: number;
  cost?: number;
}

const effectNames: Record<RealmProvinceEffectKind, string> = {
  gold: ' gold', reserves: ' reserves', supplies: ' supplies', growth: ' city growth', garrison: ' garrison strength',
  gate: ' gate strength', dock: ' dock condition', income: ' gold per turn', harvest: ' harvest per turn',
  production: ' production per turn', 'food-upkeep': ' food upkeep per turn', 'growth-rate': ' growth per turn',
  'garrison-recovery': ' garrison replenishment', 'gate-repair': ' gate repair per turn', 'army-movement': ' movement points for local armies',
  'infantry-drill': ' infantry morale and +2 defense at the start of battle',
  'archery-drill': ' foot and mounted archer morale and +2 defense at the start of battle',
  'cavalry-drill': ' melee cavalry morale and +2 defense at the start of battle',
  'fleet-movement': ' movement points for fleets in port', 'construction-speed': ' construction progress per turn',
  'construction-discount': '% construction discount',
};

const effect = (kind: RealmProvinceEffectKind, amount: number, commodity?: ProvinceCommodity): RealmProvinceEffect => ({
  kind, amount, ...(commodity ? { commodity } : {}),
  label: `${amount > 0 ? '+' : '−'}${Math.abs(amount)}${effectNames[kind]}${commodity ? ` · ${commodityNames[commodity]}` : ''}`,
});

export const immediateProvinceEffects: readonly RealmProvinceEffectKind[] = ['gold', 'reserves', 'supplies', 'growth', 'garrison', 'gate', 'dock'];

export const realmProvinceEventCatalog = [
  { kind: 'fair', title: 'Great Road Fair', description: 'Merchants have filled the treasury. The city earns extra revenue during the fair.', site: 'city', turns: 2,
    effects: [effect('gold', 13), effect('income', 6)] },
  { kind: 'found-coins', title: 'The Old Ferryman’s Hoard', description: 'Paving workers found a sealed chest. Its coins went to the city treasury.', site: 'any', turns: 0,
    effects: [effect('gold', 28)] },
  { kind: 'granary-fire', title: 'Granary Fire', description: 'The fire destroyed some stores. Merchants will avoid the damaged yard for several turns.', site: 'food', turns: 2,
    effects: [effect('supplies', -6, 'food'), effect('income', -4)] },
  { kind: 'broken-dike', title: 'Broken Dike', description: 'Water flooded the lowlands. Harvests will fall while villages restore their fields.', site: 'food', turns: 3,
    effects: [effect('growth', -10), effect('harvest', -3)] },
  { kind: 'good-catch', title: 'Great Fish Run', description: 'Fishers returned with full nets and found new fishing grounds.', site: 'coast', turns: 2,
    effects: [effect('supplies', 8, 'food'), effect('harvest', 3)] },
  { kind: 'migrants', title: 'Settler Families', description: 'A caravan of families found shelter. New residents settle their yards and replenish the reserve.', site: 'inland', turns: 2,
    effects: [effect('reserves', 7), effect('growth-rate', 4)] },
  { kind: 'new-seam', title: 'Rich Ore Vein', description: 'Miners found a new ore seam. Production rises while they work it.', site: 'iron', turns: 3,
    effects: [effect('supplies', 3, 'iron'), effect('production', 2, 'iron')] },
  { kind: 'mine-collapse', title: 'Mine Collapse', description: 'A tunnel has collapsed. Clearing the rubble reduces ordinary output.', site: 'iron', turns: 2,
    effects: [effect('production', -2, 'iron'), effect('gold', -9)] },
  { kind: 'old-quarry', title: 'Abandoned Quarry', description: 'Stonecutters reopened a forgotten quarry and cleared the wagon approach.', site: 'stone', turns: 3,
    effects: [effect('supplies', 5, 'stone'), effect('production', 2, 'stone')] },
  { kind: 'landslide', title: 'Road Landslide', description: 'A slope has blocked several approaches. Stone deliveries and army movement slow while they are cleared.', site: 'inland', turns: 2,
    effects: [effect('supplies', -3, 'stone'), effect('army-movement', -10)] },
  { kind: 'fallen-forest', title: 'Windthrown Forest', description: 'A storm felled many trees. Woodcutters will recover the timber before it gets damp.', site: 'timber', turns: 2,
    effects: [effect('supplies', 7, 'timber'), effect('production', 2, 'timber')] },
  { kind: 'timber-blight', title: 'Tree Disease', description: 'Forest wardens have closed infected stands. Output falls during sanitary felling.', site: 'timber', turns: 3,
    effects: [effect('production', -2, 'timber')] },
  { kind: 'spawning-ban', title: 'Spawning Closure', description: 'Elders are protecting fishing grounds. The city must manage with smaller catches for the next few turns.', site: 'coast', turns: 2,
    effects: [effect('harvest', -3), effect('food-upkeep', 1)] },
  { kind: 'broken-pier', title: 'Barge Damages Pier', description: 'A runaway barge damaged the pier. Port crews need time to clear the approach.', site: 'coast', turns: 2,
    effects: [effect('dock', -24), effect('fleet-movement', -12)] },
  { kind: 'harbor-hands', title: 'Harbour Carpenters’ Guild', description: 'Independent crews replaced rotten piles and cleared the harbour at no cost.', site: 'coast', turns: 2,
    effects: [effect('dock', 22), effect('fleet-movement', 8)] },
  { kind: 'recruitment-feast', title: 'Volunteer Gathering', description: 'After the city games, volunteers joined the reserve and helped the local guard.', site: 'any', turns: 0,
    effects: [effect('reserves', 13), effect('garrison', 8)] },
  { kind: 'lost-supply-wagon', title: 'Lost Supply Convoy', description: 'The storekeepers never received the convoy. Food and timber stocks had to be reduced.', site: 'any', turns: 0,
    effects: [effect('supplies', -5, 'food'), effect('supplies', -3, 'timber')] },
  { kind: 'wall-subsidence', title: 'Sinking Gates', description: 'The old foundation cracked. The gates lost strength and repairs slowed.', site: 'city', turns: 2,
    effects: [effect('gate', -18), effect('gate-repair', -6)] },
  { kind: 'guild-repairs', title: 'Guilds Reinforce the Gates', description: 'Stonecutters offered to reinforce the entrance at their own expense and left a crew in town.', site: 'city', turns: 2,
    effects: [effect('gate', 20), effect('gate-repair', 8)] },
  { kind: 'bad-water', title: 'Contaminated Well', description: 'Water must be hauled in while the source of contamination is sought. Ration costs have risen.', site: 'any', turns: 2,
    effects: [effect('garrison', -6), effect('food-upkeep', 2)] },
  { kind: 'food-preservation', title: 'Preserving Provisions', description: 'Local families built a shared cellar. Rations keep longer and the city consumes less food.', site: 'any', turns: 3,
    effects: [effect('food-upkeep', -2)] },
  { kind: 'tax-strike', title: 'Market Toll Dispute', description: 'Trading rows closed in protest. Less gold reaches the treasury until the dispute ends.', site: 'city', turns: 3,
    effects: [effect('income', -6), effect('growth-rate', -3)] },
  { kind: 'night-resupply', title: 'Night Garrison Supply', description: 'Under cover of darkness, residents carried supplies through the siege lines.', site: 'siege', turns: 0,
    effects: [effect('supplies', 6, 'food'), effect('garrison', 12)] },
  { kind: 'stray-shot', title: 'Hit on the Gatehouse Store', description: 'A siege projectile shattered the storehouse and wounded its guards.', site: 'siege', turns: 0,
    effects: [effect('gate', -12), effect('garrison', -5), effect('supplies', -3, 'food')] },
  { kind: 'master-builder', title: 'An Architect Offers Service', description: 'An architect will plan costs and hire a trained crew for city projects.', site: 'any', turns: 3, cost: 54,
    effects: [effect('construction-speed', 1), effect('construction-discount', 15)] },
  { kind: 'master-hydrology', title: 'Water Engineer at the Gates', description: 'An engineer will drain excess water and irrigate dry soil.', site: 'food', turns: 4, cost: 42,
    effects: [effect('harvest', 5), effect('growth-rate', 4)] },
  { kind: 'master-medicine', title: 'A Physician Seeks Patronage', description: 'A physician will care for the local guard and help restore city life after illness.', site: 'any', turns: 3, cost: 38,
    effects: [effect('garrison-recovery', 18), effect('growth-rate', 4)] },
  { kind: 'master-routes', title: 'A Guide Offers Services', description: 'A guide will mark trails and establish supply caches for field units.', site: 'inland', turns: 3, cost: 34,
    effects: [effect('army-movement', 14), effect('food-upkeep', -1)] },
  { kind: 'master-pilot', title: 'The Returning Pilot', description: 'A pilot will teach local crews to guide fleets through shallows faster.', site: 'coast', turns: 3, cost: 40,
    effects: [effect('fleet-movement', 18)] },
  { kind: 'master-steward', title: 'The Merchant Chamber’s Reckoner', description: 'A merchant’s reckoner will improve toll collection and reduce grain losses in warehouses.', site: 'city', turns: 4, cost: 41,
    effects: [effect('income', 13), effect('food-upkeep', -1)] },
  { kind: 'master-mason', title: 'A Mason Offers Gate Repairs', description: 'A mason brings gate repair tools, and his apprentices will help with city construction.', site: 'city', turns: 3, cost: 47,
    effects: [effect('gate-repair', 16), effect('construction-discount', 12)] },
  { kind: 'master-forge', title: 'Ore Supplier and Smith', description: 'A travelling smith promises to open a spare ore store and improve smelting.', site: 'any', turns: 3, cost: 35,
    effects: [effect('production', 3, 'iron'), effect('garrison-recovery', 6)] },
  { kind: 'master-carpentry', title: 'Carpenter and Apprentices', description: 'A carpentry crew will supply more timber and reduce the cost of new buildings.', site: 'any', turns: 3, cost: 33,
    effects: [effect('production', 3, 'timber'), effect('construction-discount', 10)] },
  { kind: 'master-quarry', title: 'Quarry Master Seeks Work', description: 'The master will supply blocks from new workings and teach workers to lay masonry.', site: 'inland', turns: 4, cost: 43,
    effects: [effect('production', 2, 'stone'), effect('gate-repair', 9)] },
  { kind: 'master-shipwright', title: 'An Old Shipwright Seeks a Berth', description: 'The shipwright will strengthen the piers and take local fleet crews under his wing.', site: 'coast', turns: 3, cost: 49,
    effects: [effect('dock', 24), effect('fleet-movement', 10), effect('construction-speed', 1)] },
  { kind: 'master-provisioner', title: 'A Provisioner Offers Supplies', description: 'The provisioner will bring the first convoy and take care of storage.', site: 'any', turns: 4, cost: 37,
    effects: [effect('supplies', 9, 'food'), effect('food-upkeep', -2), effect('harvest', 2)] },
  { kind: 'master-infantry', title: 'Veteran Shield Trainer', site: 'any', turns: 4, cost: 55,
    description: 'A veteran will teach militia, swordsmen and spearmen to hold formation under pressure throughout the realm.',
    effects: [effect('infantry-drill', 7)] },
  { kind: 'master-archery', title: 'Master of Long-Range Archery', site: 'any', turns: 4, cost: 45,
    description: 'An archer will teach troops to reposition under fire and cover comrades. All archers in the realm may train.',
    effects: [effect('archery-drill', 7)] },
  { kind: 'master-cavalry', title: 'Cavalry Instructor', site: 'any', turns: 4, cost: 50,
    description: 'A rider offers to train the realm’s cavalry to countercharge. Horse archers train separately.',
    effects: [effect('cavalry-drill', 7)] },
] satisfies readonly RealmProvinceEventDefinition[];
