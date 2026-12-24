type TraditionEffect = 'rally' | 'river-post' | 'garrison-shield' | 'army-vision' | 'forest-concealment' | 'shoal-speed'
  | 'agent-vision' | 'spear-discount' | 'port-income' | 'city-vision' | 'construction-discount' | 'army-movement'
  | 'growth' | 'fleet-vision' | 'bow-morale' | 'fleet-movement' | 'timber' | 'fog-vision' | 'agent-discount'
  | 'siege-resistance' | 'gate-repair' | 'harvest' | 'agent-movement' | 'ship-discount';

interface FactionTradition {
  name: string;
  description: string;
  effect: TraditionEffect;
  amount: number;
}

const traditions: Readonly<Record<number, FactionTradition>> = {
  1: { name: 'Roll Call', description: 'Light swordsmen and spearmen gain 4 morale when they first fall to 50.', effect: 'rally', amount: 4 },
  2: { name: 'River Post', description: 'Open trade voyages reveal foreign fleets along their routes.', effect: 'river-post', amount: 1 },
  3: { name: 'Duty Crew', description: 'During a siege, the crew absorbs the first 8 casualties of one garrison unit.', effect: 'garrison-shield', amount: 8 },
  4: { name: 'High Watch', description: 'Field armies see 6 steps farther on the campaign map.', effect: 'army-vision', amount: 6 },
  5: { name: 'Dappled Ridge', description: 'Forests conceal armies from observers for an additional 3 steps.', effect: 'forest-concealment', amount: 3 },
  6: { name: 'Shallow Waters', description: 'Ships retain 60% of their speed in shallows during naval battles instead of the usual 50%.', effect: 'shoal-speed', amount: 0.1 },
  7: { name: 'Reed Paths', description: 'Independent agents see 3 steps farther.', effect: 'agent-vision', amount: 3 },
  8: { name: 'Long Shaft', description: 'Recruiting foot spearmen costs 6% less gold.', effect: 'spear-discount', amount: 6 },
  9: { name: 'Strait Toll', description: 'An open port voyage grants the treasury 3 extra gold per turn. This bonus applies once per realm.', effect: 'port-income', amount: 3 },
  10: { name: 'Watch Tiers', description: 'Cities see 4 steps farther.', effect: 'city-vision', amount: 4 },
  11: { name: 'Guild Measure', description: 'City projects cost 5% less gold.', effect: 'construction-discount', amount: 5 },
  12: { name: 'Serpent Trail', description: 'Land armies gain 5 extra movement points at the start of their turn.', effect: 'army-movement', amount: 5 },
  13: { name: 'Courtyard Exchange', description: 'Supplied cities gain 2 extra growth points per turn. Disease and siege suspend the bonus.', effect: 'growth', amount: 2 },
  14: { name: 'Eye of the Strait', description: 'Fleets see 4 steps farther on the campaign map.', effect: 'fleet-vision', amount: 4 },
  15: { name: 'White Plume', description: 'Foot archers begin battles with 3 extra morale points.', effect: 'bow-morale', amount: 3 },
  16: { name: 'Red Sail', description: 'Fleets gain 5 extra movement points at the start of their turn.', effect: 'fleet-movement', amount: 5 },
  17: { name: 'Selected Timber', description: 'Unbesieged timber sites produce 1 extra timber each, up to 3 per realm per turn.', effect: 'timber', amount: 3 },
  18: { name: 'Twilight Watch', description: 'City, army and fleet patrols see 3 steps farther in fog.', effect: 'fog-vision', amount: 3 },
  19: { name: 'Guest Threshold', description: 'Recruiting any agent costs 5% less gold.', effect: 'agent-discount', amount: 5 },
  20: { name: 'Embedded Beams', description: 'Gates lose up to 3 fewer strength points per siege turn.', effect: 'siege-resistance', amount: 3 },
  21: { name: 'Alder Ties', description: 'After a siege ends, gates recover 5 extra strength points per turn.', effect: 'gate-repair', amount: 5 },
  22: { name: 'Canal Stores', description: 'Unbesieged food sites produce 1 extra food each, up to 3 per realm per turn.', effect: 'harvest', amount: 3 },
  23: { name: 'Quiet Trail', description: 'Agents gain 5 extra movement points at the start of their turn.', effect: 'agent-movement', amount: 5 },
  24: { name: 'Shell Shipyard', description: 'Building a ship costs 6% less gold.', effect: 'ship-discount', amount: 6 },
};

export function realmFactionTradition(faction: number | null | undefined): FactionTradition | undefined {
  return faction == null ? undefined : traditions[faction];
}

export function factionTraditionBonus(faction: number | null | undefined, effect: TraditionEffect): number {
  const tradition = realmFactionTradition(faction);
  return tradition?.effect === effect ? tradition.amount : 0;
}
