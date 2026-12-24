import { trainingText } from './campaign-training-types';
import type { TrainingLesson } from './campaign-training-types';

export const economyLessons: readonly TrainingLesson[] = [
  {
    id: 'read-a-province',
    group: 'economy',
    title: trainingText('read-a-province.title'),
    summary: trainingText('read-a-province.summary'),
    codex: 'population',
    steps: [
      {
        title: trainingText('read-a-province.step-1.title'),
        action: trainingText('read-a-province.step-1.action'),
        result: trainingText('read-a-province.step-1.result'),
      },
      {
        title: trainingText('read-a-province.step-2.title'),
        action: trainingText('read-a-province.step-2.action'),
        result: trainingText('read-a-province.step-2.result'),
      },
      {
        title: trainingText('read-a-province.step-3.title'),
        action: trainingText('read-a-province.step-3.action'),
        result: trainingText('read-a-province.step-3.result'),
      },
    ],
  },
  {
    id: 'read-the-ledger',
    group: 'economy',
    title: trainingText('read-the-ledger.title'),
    summary: trainingText('read-the-ledger.summary'),
    codex: 'turn-economy',
    steps: [
      {
        title: trainingText('read-the-ledger.step-1.title'),
        action: trainingText('read-the-ledger.step-1.action'),
        result: trainingText('read-the-ledger.step-1.result'),
      },
      {
        title: trainingText('read-the-ledger.step-2.title'),
        action: trainingText('read-the-ledger.step-2.action'),
        result: trainingText('read-the-ledger.step-2.result'),
      },
      {
        title: trainingText('read-the-ledger.step-3.title'),
        action: trainingText('read-the-ledger.step-3.action'),
        result: trainingText('read-the-ledger.step-3.result'),
      },
    ],
  },
  {
    id: 'feed-the-realm',
    group: 'economy',
    title: trainingText('feed-the-realm.title'),
    summary: trainingText('feed-the-realm.summary'),
    codex: 'supplies',
    steps: [
      {
        title: trainingText('feed-the-realm.step-1.title'),
        action: trainingText('feed-the-realm.step-1.action'),
        result: trainingText('feed-the-realm.step-1.result'),
      },
      {
        title: trainingText('feed-the-realm.step-2.title'),
        action: trainingText('feed-the-realm.step-2.action'),
        result: trainingText('feed-the-realm.step-2.result'),
      },
      {
        title: trainingText('feed-the-realm.step-3.title'),
        action: trainingText('feed-the-realm.step-3.action'),
        result: trainingText('feed-the-realm.step-3.result'),
      },
    ],
  },
  {
    id: 'set-city-taxes',
    group: 'economy',
    title: trainingText('set-city-taxes.title'),
    summary: trainingText('set-city-taxes.summary'),
    codex: 'taxes',
    steps: [
      {
        title: trainingText('set-city-taxes.step-1.title'),
        action: trainingText('set-city-taxes.step-1.action'),
        result: trainingText('set-city-taxes.step-1.result'),
      },
      {
        title: trainingText('set-city-taxes.step-2.title'),
        action: trainingText('set-city-taxes.step-2.action'),
        result: trainingText('set-city-taxes.step-2.result'),
      },
      {
        title: trainingText('set-city-taxes.step-3.title'),
        action: trainingText('set-city-taxes.step-3.action'),
        result: trainingText('set-city-taxes.step-3.result'),
      },
    ],
  },
  {
    id: 'queue-a-city-project',
    group: 'economy',
    title: trainingText('queue-a-city-project.title'),
    summary: trainingText('queue-a-city-project.summary'),
    codex: 'city-projects',
    steps: [
      {
        title: trainingText('queue-a-city-project.step-1.title'),
        action: trainingText('queue-a-city-project.step-1.action'),
        result: trainingText('queue-a-city-project.step-1.result'),
      },
      {
        title: trainingText('queue-a-city-project.step-2.title'),
        action: trainingText('queue-a-city-project.step-2.action'),
        result: trainingText('queue-a-city-project.step-2.result'),
      },
      {
        title: trainingText('queue-a-city-project.step-3.title'),
        action: trainingText('queue-a-city-project.step-3.action'),
        result: trainingText('queue-a-city-project.step-3.result'),
      },
    ],
  },
  {
    id: 'repair-or-demolish',
    group: 'economy',
    title: trainingText('repair-or-demolish.title'),
    summary: trainingText('repair-or-demolish.summary'),
    codex: 'city-projects',
    steps: [
      {
        title: trainingText('repair-or-demolish.step-1.title'),
        action: trainingText('repair-or-demolish.step-1.action'),
        result: trainingText('repair-or-demolish.step-1.result'),
      },
      {
        title: trainingText('repair-or-demolish.step-2.title'),
        action: trainingText('repair-or-demolish.step-2.action'),
        result: trainingText('repair-or-demolish.step-2.result'),
      },
      {
        title: trainingText('repair-or-demolish.step-3.title'),
        action: trainingText('repair-or-demolish.step-3.action'),
        result: trainingText('repair-or-demolish.step-3.result'),
      },
    ],
  },
  {
    id: 'manage-occupation',
    group: 'economy',
    title: trainingText('manage-occupation.title'),
    summary: trainingText('manage-occupation.summary'),
    codex: 'occupation',
    steps: [
      {
        title: trainingText('manage-occupation.step-1.title'),
        action: trainingText('manage-occupation.step-1.action'),
        result: trainingText('manage-occupation.step-1.result'),
      },
      {
        title: trainingText('manage-occupation.step-2.title'),
        action: trainingText('manage-occupation.step-2.action'),
        result: trainingText('manage-occupation.step-2.result'),
      },
      {
        title: trainingText('manage-occupation.step-3.title'),
        action: trainingText('manage-occupation.step-3.action'),
        result: trainingText('manage-occupation.step-3.result'),
      },
    ],
  },
  {
    id: 'train-army-units',
    group: 'economy',
    title: trainingText('train-army-units.title'),
    summary: trainingText('train-army-units.summary'),
    codex: 'recruitment',
    steps: [
      {
        title: trainingText('train-army-units.step-1.title'),
        action: trainingText('train-army-units.step-1.action'),
        result: trainingText('train-army-units.step-1.result'),
      },
      {
        title: trainingText('train-army-units.step-2.title'),
        action: trainingText('train-army-units.step-2.action'),
        result: trainingText('train-army-units.step-2.result'),
      },
      {
        title: trainingText('train-army-units.step-3.title'),
        action: trainingText('train-army-units.step-3.action'),
        result: trainingText('train-army-units.step-3.result'),
      },
    ],
  },
  {
    id: 'recover-and-retrain',
    group: 'economy',
    title: trainingText('recover-and-retrain.title'),
    summary: trainingText('recover-and-retrain.summary'),
    codex: 'retraining',
    steps: [
      {
        title: trainingText('recover-and-retrain.step-1.title'),
        action: trainingText('recover-and-retrain.step-1.action'),
        result: trainingText('recover-and-retrain.step-1.result'),
      },
      {
        title: trainingText('recover-and-retrain.step-2.title'),
        action: trainingText('recover-and-retrain.step-2.action'),
        result: trainingText('recover-and-retrain.step-2.result'),
      },
      {
        title: trainingText('recover-and-retrain.step-3.title'),
        action: trainingText('recover-and-retrain.step-3.action'),
        result: trainingText('recover-and-retrain.step-3.result'),
      },
    ],
  },
  {
    id: 'transfer-recruits',
    group: 'economy',
    title: trainingText('transfer-recruits.title'),
    summary: trainingText('transfer-recruits.summary'),
    codex: 'land-movement',
    steps: [
      {
        title: trainingText('transfer-recruits.step-1.title'),
        action: trainingText('transfer-recruits.step-1.action'),
        result: trainingText('transfer-recruits.step-1.result'),
      },
      {
        title: trainingText('transfer-recruits.step-2.title'),
        action: trainingText('transfer-recruits.step-2.action'),
        result: trainingText('transfer-recruits.step-2.result'),
      },
      {
        title: trainingText('transfer-recruits.step-3.title'),
        action: trainingText('transfer-recruits.step-3.action'),
        result: trainingText('transfer-recruits.step-3.result'),
      },
    ],
  },
  {
    id: 'build-and-repair-ships',
    group: 'trade',
    title: trainingText('build-and-repair-ships.title'),
    summary: trainingText('build-and-repair-ships.summary'),
    codex: 'ports',
    steps: [
      {
        title: trainingText('build-and-repair-ships.step-1.title'),
        action: trainingText('build-and-repair-ships.step-1.action'),
        result: trainingText('build-and-repair-ships.step-1.result'),
      },
      {
        title: trainingText('build-and-repair-ships.step-2.title'),
        action: trainingText('build-and-repair-ships.step-2.action'),
        result: trainingText('build-and-repair-ships.step-2.result'),
      },
      {
        title: trainingText('build-and-repair-ships.step-3.title'),
        action: trainingText('build-and-repair-ships.step-3.action'),
        result: trainingText('build-and-repair-ships.step-3.result'),
      },
    ],
  },
  {
    id: 'open-a-voyage',
    group: 'trade',
    title: trainingText('open-a-voyage.title'),
    summary: trainingText('open-a-voyage.summary'),
    codex: 'ports',
    steps: [
      {
        title: trainingText('open-a-voyage.step-1.title'),
        action: trainingText('open-a-voyage.step-1.action'),
        result: trainingText('open-a-voyage.step-1.result'),
      },
      {
        title: trainingText('open-a-voyage.step-2.title'),
        action: trainingText('open-a-voyage.step-2.action'),
        result: trainingText('open-a-voyage.step-2.result'),
      },
      {
        title: trainingText('open-a-voyage.step-3.title'),
        action: trainingText('open-a-voyage.step-3.action'),
        result: trainingText('open-a-voyage.step-3.result'),
      },
    ],
  },
  {
    id: 'spot-and-contract-trade',
    group: 'trade',
    title: trainingText('spot-and-contract-trade.title'),
    summary: trainingText('spot-and-contract-trade.summary'),
    codex: 'trade-contracts',
    steps: [
      {
        title: trainingText('spot-and-contract-trade.step-1.title'),
        action: trainingText('spot-and-contract-trade.step-1.action'),
        result: trainingText('spot-and-contract-trade.step-1.result'),
      },
      {
        title: trainingText('spot-and-contract-trade.step-2.title'),
        action: trainingText('spot-and-contract-trade.step-2.action'),
        result: trainingText('spot-and-contract-trade.step-2.result'),
      },
      {
        title: trainingText('spot-and-contract-trade.step-3.title'),
        action: trainingText('spot-and-contract-trade.step-3.action'),
        result: trainingText('spot-and-contract-trade.step-3.result'),
      },
    ],
  },
  {
    id: 'intercept-a-trade-route',
    group: 'trade',
    title: trainingText('intercept-a-trade-route.title'),
    summary: trainingText('intercept-a-trade-route.summary'),
    codex: 'trade-interception',
    steps: [
      {
        title: trainingText('intercept-a-trade-route.step-1.title'),
        action: trainingText('intercept-a-trade-route.step-1.action'),
        result: trainingText('intercept-a-trade-route.step-1.result'),
      },
      {
        title: trainingText('intercept-a-trade-route.step-2.title'),
        action: trainingText('intercept-a-trade-route.step-2.action'),
        result: trainingText('intercept-a-trade-route.step-2.result'),
      },
      {
        title: trainingText('intercept-a-trade-route.step-3.title'),
        action: trainingText('intercept-a-trade-route.step-3.action'),
        result: trainingText('intercept-a-trade-route.step-3.result'),
      },
    ],
  },
  {
    id: 'blockade-or-relieve-a-port',
    group: 'trade',
    title: trainingText('blockade-or-relieve-a-port.title'),
    summary: trainingText('blockade-or-relieve-a-port.summary'),
    codex: 'ports',
    steps: [
      {
        title: trainingText('blockade-or-relieve-a-port.step-1.title'),
        action: trainingText('blockade-or-relieve-a-port.step-1.action'),
        result: trainingText('blockade-or-relieve-a-port.step-1.result'),
      },
      {
        title: trainingText('blockade-or-relieve-a-port.step-2.title'),
        action: trainingText('blockade-or-relieve-a-port.step-2.action'),
        result: trainingText('blockade-or-relieve-a-port.step-2.result'),
      },
      {
        title: trainingText('blockade-or-relieve-a-port.step-3.title'),
        action: trainingText('blockade-or-relieve-a-port.step-3.action'),
        result: trainingText('blockade-or-relieve-a-port.step-3.result'),
      },
    ],
  },
  {
    id: 'irrigation-under-siege',
    group: 'economy',
    title: trainingText('irrigation-under-siege.title'),
    summary: trainingText('irrigation-under-siege.summary'),
    codex: 'supplies',
    steps: [
      {
        title: trainingText('irrigation-under-siege.step-1.title'),
        action: trainingText('irrigation-under-siege.step-1.action'),
        result: trainingText('irrigation-under-siege.step-1.result'),
      },
      {
        title: trainingText('irrigation-under-siege.step-2.title'),
        action: trainingText('irrigation-under-siege.step-2.action'),
        result: trainingText('irrigation-under-siege.step-2.result'),
      },
      {
        title: trainingText('irrigation-under-siege.step-3.title'),
        action: trainingText('irrigation-under-siege.step-3.action'),
        result: trainingText('irrigation-under-siege.step-3.result'),
      },
    ],
  },
  {
    id: 'campaign-journal',
    group: 'world',
    title: trainingText('campaign-journal.title'),
    summary: trainingText('campaign-journal.summary'),
    codex: 'chronicle',
    steps: [
      {
        title: trainingText('campaign-journal.step-1.title'),
        action: trainingText('campaign-journal.step-1.action'),
        result: trainingText('campaign-journal.step-1.result'),
      },
      {
        title: trainingText('campaign-journal.step-2.title'),
        action: trainingText('campaign-journal.step-2.action'),
        result: trainingText('campaign-journal.step-2.result'),
      },
      {
        title: trainingText('campaign-journal.step-3.title'),
        action: trainingText('campaign-journal.step-3.action'),
        result: trainingText('campaign-journal.step-3.result'),
      },
    ],
  },
];
