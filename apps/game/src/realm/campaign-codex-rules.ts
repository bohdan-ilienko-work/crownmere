import { battleWeatherArticle } from './campaign-codex-weather'
import type { CodexArticle } from './campaign-codex-types'

export const campaignRuleArticles: CodexArticle[] = [
  {
    id: 'diplomacy', section: 'diplomacy', title: 'Relations between realms',
    summary: 'The council shows your agreements and intelligence about other realms gathered by agents.',
    keywords: ['council', 'borders', 'reputation', 'betrayal', 'attitude'],
    paragraphs: [
      'Peace, war and truce are defined for each pair of realms. Each side’s opinion of the other changes independently. Breaking a treaty harms relations with the injured party and your reputation with other rulers.',
      'Realms consider past treaties, captures, blockades, common enemies and the ruler’s character. Bots negotiate with the player and one another. Recently sighted troops help assess border threats.',
      'Other realms’ relations are revealed by intelligence operations. A partial report identifies the relationship; a full report shows its terms when observed. Tap a portrait on the relation card to negotiate with that realm.',
    ],
    related: ['treaties', 'negotiations', 'war', 'alliances', 'vassalage', 'dynasties'],
  },
  {
    id: 'treaties', section: 'diplomacy', title: 'Treaties and duration',
    summary: 'Treaty status determines whether you can trade, cross borders or count on military aid.',
    choices: [
      { title: 'Trade', text: 'Trade treaties can run with several partners at once. Sea deals also require operational ports and an open route.' },
      { title: 'Non-aggression', text: 'Commits both parties to peace while the treaty lasts.' },
      { title: 'Military access', text: 'Allows passage through the other party’s territory. The package can specify which side grants access.' },
      { title: 'Alliance', text: 'Allows you to call an ally to defence and receive help from its nearby armies in a common war.' },
      { title: 'Peace and truce', text: 'Both end hostilities. Only a vassal seeking independence may declare war during a truce.' },
    ],
    paragraphs: ['A treaty can be terminated by notice. It remains in force until the end of the next round. For a fixed-term package, notice affects its linked obligations.'],
    related: ['diplomacy', 'negotiations', 'passage', 'alliances'],
  },
  {
    id: 'negotiations', section: 'diplomacy', title: 'Offers, demands and counteroffers',
    summary: 'Combine a treaty, military access, tribute and a hostage in one offer.',
    keywords: ['ultimatum', 'tribute', 'hostage', 'realms', 'negotiations', 'counteroffer'],
    facts: [
      { label: 'Terms in package', value: 'From 1 to 6' },
      { label: 'Treaty duration', value: 'From 1 to 8 rounds' },
      { label: 'Tribute', value: '1–500 units per payment, up to 8 payments' },
      { label: 'Counteroffers', value: 'Up to 3 per negotiation' },
    ],
    paragraphs: [
      'Accept the whole package, reject it or propose your own terms. If the sides are at war, the package must include peace or a truce. Demands depend on a visible advantage at the border, relations and the ruler’s willingness to concede.',
      'Pay in gold, food, timber, stone or iron. Choose who pays, how much and how often for each resource. The first payment is due on signing. The rest are due at the start of the payer’s turns. A missed payment ends the agreement.',
      'An available adult family member may be offered as a hostage. The ruler and designated heir stay home.',
      'In return for payment or a treaty, ask a realm to declare war, end trade, revoke military access or break an alliance with a third realm. You can demand the same terms in an ultimatum. The terms take effect once accepted, subject to treaty notice periods.',
      'You can ask any realm for gold or resources. Military aid does not require an alliance if both realms have a common enemy. The deal names the province to defend. Reinforcements stay under the command of the realm that sent them.',
    ],
    related: ['treaties', 'war', 'dynasties', 'passage', 'vassalage'],
  },
  {
    id: 'war', section: 'diplomacy', title: 'War declarations, peace and broken treaties',
    summary: 'War allows attacks against enemy field armies, cities and fleets.',
    paragraphs: [
      'Declaring war while bound by an agreement requires confirmation. The injured realm and outside rulers remember a betrayal. A vassal may break a truce to fight for independence.',
      'Peace and truce lift sieges between the parties. Access is checked again for armies and routes that relied on the state of war.',
      'Defenders may call an ally when attacked. Until the ally answers, its own relations with the attacker determine its status.',
    ],
    related: ['diplomacy', 'treaties', 'alliances', 'passage', 'occupation', 'siege', 'vassalage'],
  },
  {
    id: 'alliances', section: 'diplomacy', title: 'Alliances and battle support',
    summary: 'An allied realm can join a defensive war and send nearby troops into battle.',
    facts: [
      { label: 'Allies at once', value: 'One' },
      { label: 'Realms required for an alliance', value: 'At least three' },
    ],
    paragraphs: [
      'After a declaration of war, defenders may be offered a chance to call an ally. An ally who accepts joins the war against the attacker. Refusal ends the alliance and worsens relations.',
      'Allied reinforcements can join when both realms are already fighting the same enemy and the army has a valid route. The player must consent to commit their army on an ally’s side. AI controls allied units belonging to other realms.',
      'An alliance shares intelligence within sight and allows local battle support. Ordinary travel through another realm still requires military access.',
    ],
    related: ['war', 'treaties', 'reinforcements', 'passage'],
  },
  {
    id: 'passage', section: 'diplomacy', title: 'Military access, withdrawal and ultimatums',
    summary: 'When access expires, the route is cancelled. If troops are abroad, both sides receive options.',
    keywords: ['border', 'jurisdiction', 'expulsion', 'ultimatum', 'route', 'dock'],
    paragraphs: [
      'Armies may cross friendly and neutral lands, enemy territory in wartime and land where they have access. A suzerain may cross its vassal’s lands. Fleets check docking rights separately.',
      'When access expires, the game checks the remaining march. An army still on permitted ground keeps its order and receives a notice. An army already in closed territory is ordered toward the nearest lawful exit over the terrain.',
      'The territory’s owner may allow the army to stay or demand its departure. Rejecting an ultimatum allows the owner to declare war under the current diplomatic conditions.',
    ],
    related: ['treaties', 'war', 'vassalage'],
  },
  {
    id: 'vassalage', section: 'diplomacy', title: 'Vassalage and restoration',
    summary: 'A vassal retains its provinces, ruler, armies and own turns.',
    keywords: ['independence', 'overlord', 'ransom', 'ultimatum', 'freedom'],
    choices: [
      { title: 'Voluntary agreement', text: 'In peacetime, offer a neighbour your service or ask them to recognise you as their overlord.' },
      { title: 'Surrender', text: 'After taking the last province, end the war and leave it to the defeated ruler as a vassal.' },
      { title: 'Restoration', text: 'An extinct realm can return as a vassal from an eligible historical province. It receives the province and begins new relations with other realms.' },
    ],
    paragraphs: [
      'A suzerain may move troops through a vassal’s lands, collect trade tribute or release that vassal.',
      'A suzerain can offer independence in exchange for gold or supplies. Select your vassal in the Council of Realms, open Vassalage and choose Freedom for aid. You can adjust the amount, resource and number of payments.',
      'On your turn, choose your suzerain in the Council of Realms. Under Independence, negotiate your release, issue an ultimatum or declare war.',
      'Offer gold, supplies, an alliance of equals or a non-aggression pact in exchange for freedom. A suzerain at war or short on resources may value the first payment especially highly. Vassalage ends on signing.',
      'An ultimatum harms relations. If the suzerain refuses, the vassal decides whether to declare war. Declaring war immediately ends vassalage and trade tribute.',
      'Use restoration in your province to view historical owners. You must retain at least one province. Only realms that actually existed in the campaign can be restored.',
    ],
    related: ['negotiations', 'occupation', 'dynasties', 'uprisings', 'passage', 'war'],
  },
  {
    id: 'occupation', section: 'diplomacy', title: 'Occupation and looting',
    summary: 'The victor takes control of the city, then decides what to do with the province.',
    choices: [
      { title: 'Annex', text: 'The city comes under direct rule. Loyalty falls and previous taxes and orders are cancelled.' },
      { title: 'Pillage', text: 'The victor takes the city, gold and materials. The province loses population, loyalty and development. Gates and pier take damage, and reserve growth temporarily falls.' },
      { title: 'Accept surrender', text: 'The surviving realm keeps its last province, ends the war and becomes the victor’s vassal.' },
      { title: 'Restore realm', text: 'An eligible historical owner returns as a vassal and receives the province.' },
    ],
    paragraphs: ['Before confirming a sack, the game shows the loot and damage. Recent looting exhausts the spoils, so repeating it causes damage without new gold or materials.'],
    related: ['vassalage', 'uprisings', 'dynasties', 'taxes', 'population', 'siege'],
  },
  {
    id: 'agents', section: 'diplomacy', title: 'How agents operate',
    summary: 'Ninjas, monks and jurists travel independently or accompany armies.',
    facts: [
      { label: 'Missions per agent', value: 'One per own turn' },
      { label: 'Mission target distance', value: 'Up to 15 campaign steps' },
    ],
    paragraphs: [
      'Each mission lists available targets, costs and movement points. Independent agents cross land borders regardless of relations. Sea travel requires available ports.',
      'Bring an agent to your army on the map to attach them. They accompany it on the campaign map. Detach them to perform independent missions.',
      'Build a ninja network in a foreign city and check Intelligence. For a detected meeting, a ninja can capture and question a diplomat, a jurist can bribe an informant, and a monk can persuade them. The forecast shows chances, reasons and risks.',
    ],
    related: ['agent-skills', 'ninja', 'monk', 'lawyer', 'passage'],
  },
  {
    id: 'agent-skills', section: 'diplomacy', title: 'Agent skills and countermeasures',
    summary: 'Agents gain levels through experience. Spend a skill point in the Skills section of their card when they level up.',
    facts: [{ label: 'Maximum rank', value: '3' }, { label: 'Skill points', value: 'One at ranks two and three' }],
    paragraphs: [
      'Mastery raises the chance of success, vigilance defends against agents, and endurance grants more movement points. Each branch has two levels.',
      'These actions target a detected nearby agent. Success depends on both agents’ ranks and skills. The mission card shows the percentage before spending gold or movement points.',
    ],
    related: ['agents', 'ninja', 'monk', 'lawyer'],
  },
  {
    id: 'ninja', section: 'diplomacy', title: 'Ninja', summary: 'Scouts cities, establishes observation networks and delays enemy armies.',
    facts: [{ label: 'Recruitment', value: '80 gold' }, { label: 'Agent movement points', value: '95' }],
    paragraphs: [
      'Scouting reveals current city information. A network keeps watch longer but can be detected; a monk’s protection hinders its establishment.',
      'A ninja can eliminate a detected agent. Sabotage delays a field army on its next turn. Assigning a ninja to an army grants it 10 extra movement points.',
    ],
    related: ['agents', 'agent-skills', 'monk', 'lawyer'],
  },
  {
    id: 'monk', section: 'diplomacy', title: 'Monk', summary: 'Protects friendly cities, undermines enemy loyalty and supports army morale.',
    facts: [{ label: 'Recruitment', value: '120 gold' }, { label: 'Agent movement points', value: '80' }],
    paragraphs: [
      'Protection strengthens loyalty in a friendly city and temporarily hinders foreign agents. Influence works on an accessible enemy army or a neutral or enemy city with fresh intelligence.',
      'A successfully converted agent joins the monk and retains experience. An attached monk increases starting morale in land battles.',
    ],
    related: ['agents', 'agent-skills', 'lawyer', 'morale', 'uprisings'],
  },
  {
    id: 'lawyer', section: 'diplomacy', title: 'Jurist', summary: 'Arrests detected agents and deals with targets whose loyalty has weakened.',
    facts: [{ label: 'Recruitment', value: '150 gold' }, { label: 'Agent movement points', value: '75' }],
    paragraphs: [
      'A jurist can temporarily detain a detected agent. Arrest is more likely on friendly territory.',
      'Bribery requires low loyalty. An enemy army must be visible and outside cities and sieges. A city cannot be bribed if it has a field army, is besieged or is the realm’s last city. The Imperial Court is taken in battle.',
    ],
    related: ['agents', 'agent-skills', 'ninja', 'monk', 'occupation'],
  },
  {
    id: 'battle-controls', section: 'battle', title: 'Unit controls and formation',
    summary: 'Select a unit. Tap the ground to move, or an enemy or fortification to attack.',
    choices: [
      { title: 'Stop', text: 'Cancels the current order and stops the selected units.' },
      { title: 'Box selection', text: 'Enable the selection box, drag across the field and release. All friendly units inside receive the next order together.' },
      { title: 'Line and column', text: 'A line holds a broad front. A column is narrower and useful on approaches and in passages.' },
      { title: 'Wedge', text: 'Select cavalry and cycle its formation to Wedge. Run and charge across open ground to strengthen the first hit. A wedge turns more slowly, is more vulnerable to arrows, and gains no charge bonus head-on against prepared spearmen.' },
      { title: 'Spread and close ranks', text: 'Spread infantry presents fewer targets to arrows but is weaker in melee. A closed spear line better holds off cavalry.' },
      { title: 'Walk and run', text: 'Running gets a unit there faster but builds fatigue. Walking and stopping allow recovery.' },
      { title: 'Dismount and mount', text: 'Riderless mounts stay where they were left and can be targeted. Troops can remount near surviving mounts when clear of melee. The foot contingent of a mixed unit follows its riders.' },
    ],
    paragraphs: [
      'Group movement distributes units among nearby free positions. Drag the field to pan and use a two-finger gesture to zoom.',
      'A new battle lasts up to 10 minutes. Orders can be issued while paused and take effect when battle resumes.',
    ],
    related: ['deployment', 'terrain', 'archers', 'walls', 'naval-battle'],
  },
  {
    id: 'deployment', section: 'battle', title: 'Deployment',
    summary: 'Before battle starts, deploy troops within your side’s green zone.',
    paragraphs: [
      'Select a unit and choose a free position in your zone. The whole formation needs a clear path from its starting position. You may move into the neutral strip and enemy sector after battle begins.',
      'During an assault, defenders deploy inside the fortress and may occupy available wall posts. Attackers start on the outer approaches. Reinforcements arrive during battle.',
    ],
    related: ['battle-controls', 'terrain', 'reinforcements', 'walls', 'battle-weather'],
  },
  {
    id: 'terrain', section: 'battle', title: 'Terrain, crossings and ambushes',
    summary: 'Tactical movement depends on rivers, bridges, fords, walls, forests and elevation.',
    paragraphs: [
      'A formation needs a passage wide enough to cross. Bridges and fords let infantry and cavalry cross where the banks connect. For several units, choose a point on the far bank. They use the approach in turn if the whole formation cannot fit at once.',
      'A unit can hide in forest. Stopping helps prepare an ambush. Nearby enemies will detect a hidden formation, and movement or attack may reveal it.',
      'Elevation affects firing range. Walls and buildings limit sight and attack lines. Choose an approach with room to turn and let neighbouring units pass.',
    ],
    related: ['deployment', 'battle-weather', 'archers', 'walls', 'battle-controls'],
  },
  battleWeatherArticle,
  {
    id: 'morale', section: 'battle', title: 'Morale, commanders and routing',
    summary: 'A unit may rout while it still has surviving fighters. Watch morale and strength on its card.',
    paragraphs: [
      'Losses, local enemy superiority and the defeat of nearby formations undermine morale. A commander’s death or the destruction of a nearby unit is especially noticeable to those who can see it.',
      'The commander enters battle with a small mounted guard, included in the army’s tactical roster for the battle. A monk attached to the army on the campaign map raises starting morale in land battles.',
      'A side loses when all units able to fight have been destroyed or routed. Battle may continue briefly for reinforcements already approaching.',
    ],
    related: ['reinforcements', 'battle-controls', 'monk', 'dynasties'],
  },
  {
    id: 'reinforcements', section: 'battle', title: 'Battle reinforcements',
    summary: 'Ready field armies nearby can enter battle from either flank.',
    facts: [
      { label: 'Map distance checked', value: 'Up to 42 steps' },
      { label: 'Maximum path cost', value: 'Up to 52 movement points' },
    ],
    paragraphs: [
      'A lawful land route to battle is required. Armies in cities, busy besieging, retreating or aboard ships do not join ordinary reinforcements.',
      'Arrival time and entry side depend on the army’s approach. You can command your reinforcements once they arrive. Reports record actual losses.',
      'An allied army may arrive if the alliance is active and the ally is already at war with the enemy. Players may accept or decline an allied call.',
    ],
    related: ['alliances', 'morale', 'siege', 'deployment'],
  },
  {
    id: 'siege', section: 'battle', title: 'Siege, assault and sally',
    summary: 'A land army at a city can lay siege or launch an assault.',
    facts: [
      { label: 'Distance from army to gate', value: 'Up to 8 steps on the campaign map' },
      { label: 'Movement points for a siege or assault', value: 'At least 10' },
      { label: 'Holding the main courtyard', value: '10 consecutive seconds' },
    ],
    paragraphs: [
      'A besieged city loses access to some services. Damage to gates and individual wall sections persists between assaults and is repaired after the siege. Keep an army nearby to maintain the siege.',
      'If both outer and inner gates fall, defenders weaken each turn the siege continues. Once resistance is exhausted, the city can be occupied without a tactical battle.',
      'Defenders may attempt a sally to lift the siege. After a successful sally, city services return on the next own turn. Naval blockade separately restricts port operations.',
      'An assault can be won by defeating the defenders or holding the key court. If time expires, the fortress stays with the defenders. After victory, choose the province’s fate.',
    ],
    related: ['walls', 'reinforcements', 'morale', 'occupation', 'naval-battle'],
  },
  {
    id: 'walls', section: 'battle', title: 'Gates, breaches and ladders',
    summary: 'Gates, towers and wall sections have separate health. Ladders and breaches provide additional ways inside.',
    choices: [
      { title: 'Gate', text: 'Target the gate you want to use. Once breached, it opens a passage for formations that can reach it.' },
      { title: 'Wall section', text: 'Select a ballista and tap the wall section you want to breach. A long wall can have several separate breaches. Stone withstands more hits than wood.' },
      { title: 'Tower', text: 'Give a siege engine a separate order to bring down a tower. The rubble no longer blocks sight, but the adjacent walls still block passage.' },
      { title: 'Ladder', text: 'Select an eligible infantry unit and target the outside face of the wall. The unit will approach, put up a ladder, and climb. Nearby engineers put up ladders faster.' },
      { title: 'Post', text: 'Defenders can occupy a free wall post. Archers can fire from there, and infantry can fight off climbers. Defenders can leave the post if an exit into the fortress is open.' },
    ],
    paragraphs: ['Infantry can use ladders. In a fortress with multiple defensive rings, look for a separate passage through the inner wall after crossing the outer one.'],
    related: ['siege', 'archers', 'engineering', 'terrain'],
  },
  {
    id: 'archers', section: 'battle', title: 'Archery and archer melee',
    summary: 'Foot and mounted archers fire while a visible target is in range and no enemy is within melee reach.',
    art: { unit: 'B' },
    paragraphs: [
      'Elevation affects range, and cover and obstacles affect whether a shot can reach its target. Archers can shoot from accessible wall posts.',
      'Archers switch to daggers in melee and stop firing even if a distant target is selected. Firing becomes available again once contact ends. Archers are weaker than swordsmen in close combat.',
      'An enemy on the ground behind a wall cannot force archers to draw their daggers. Close combat at a wall post begins when an enemy climbs a ladder and reaches the defenders.',
    ],
    related: ['walls', 'terrain', 'battle-controls', 'battle-weather'],
  },
  {
    id: 'engineering', section: 'battle', title: 'Engineers and siege engines',
    summary: 'Engineers build field defences. Siege engines vary in range and the targets they are best used against.',
    art: { unit: 'ENG' },
    facts: [
      { label: 'Engineer unit’s material supply', value: '3 units per battle' },
      { label: 'Stakes', value: '1 unit, 4 seconds to build' },
      { label: 'Earthwork', value: '2 units, 6 seconds to build' },
    ],
    paragraphs: [
      'Select engineers, tap the obstacle button, and choose a clear patch of ground. Stakes hinder cavalry. An earthwork slows the approach and provides cover from missiles. The engineers will move to the site and start building.',
      'Battering rams and siege wagons are used against gates and need an escort. Ballistae strike from a distance and lose effectiveness at point-blank range. Engineers help put up ladders faster when they are near the site.',
      'Catapults lob stones over walls. Open order reduces infantry losses. Trebuchets reload more slowly and fire from farther away. They excel at battering walls and towers.',
    ],
    related: ['walls', 'siege', 'terrain', 'battle-weather', 'unit-CAT', 'unit-TREB'],
  },
  {
    id: 'naval-battle', section: 'battle', title: 'Naval battle and zone control',
    summary: 'At sea, disable the enemy fleet or gain and hold superiority in the control zone.',
    paragraphs: [
      'Tap the water to move ships to that point or tap an enemy vessel to engage it. Your ships must outweigh the enemy ships inside the circle for 20 seconds. A tie resets control progress.',
      'Shorelines and shallows affect courses and speed. Ships need space to approach and hold position. A victory near a port may let your fleet establish a blockade.',
    ],
    related: ['battle-controls', 'battle-replay', 'siege', 'battle-weather'],
  },
  {
    id: 'battle-replay', section: 'battle', title: 'Reports, autoresolve and replay',
    summary: 'The report shows results and losses. Replay reproduces the battle using recorded orders.',
    paragraphs: [
      'Before battle, choose manual control or auto-resolve. Auto-resolve uses the same rules for movement, combat, reinforcements, courtyard capture, and naval control.',
      'Open a replay to watch the recorded battle. You can pause it or change the playback speed.',
    ],
    related: ['battle-controls', 'reinforcements', 'occupation', 'naval-battle'],
  },
]
