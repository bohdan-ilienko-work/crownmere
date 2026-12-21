import { describe, expect, it } from 'vitest'
import {
  advanceDiplomacy, answerAllianceCall, canEnterLand, createDiplomacy, declareWar, diplomaticStatus,
  evaluateAgreement, getDiplomaticPair, hasTreaty, notifyTreatyTermination, offerAgreement, recordBlockade, recordCapture,
  relationship, respondToAgreement, tradePayout, treatyPartner, treatyPartners, type Agreement, type DiplomacyState,
} from './diplomacy'

function agree(state: DiplomacyState, from: number, to: number, treaty: Agreement) {
  expect(offerAgreement(state, from, to, treaty).ok).toBe(true)
  const request = state.pending!
  expect(respondToAgreement(state, to, request.id, true).ok).toBe(true)
}

describe('Crownmere diplomacy', () => {
  it('pays once per eligible trade agreement and expires each memory independently', () => {
    const diplomacy = createDiplomacy([1, 2, 3])
    agree(diplomacy, 1, 2, 'trade')
    for (const round of [2, 3, 4]) {
      advanceDiplomacy(diplomacy, round)
      expect(tradePayout(diplomacy, 2, { 1: 2, 2: 1 })).toEqual({ base: 25, bonus: 8, partnerId: 1 })
      tradePayout(diplomacy, 2, { 1: 2, 2: 1 })
    }
    expect(tradePayout(diplomacy, 1, { 1: 2, 2: 0 }).bonus).toBe(0)
    expect(relationship(diplomacy, 2, 1)).toBe(12)
    expect(relationship(diplomacy, 1, 2)).toBe(0)
    advanceDiplomacy(diplomacy, 5)
    expect(declareWar(diplomacy, 1, 2)).toEqual({ ok: false, reason: 'confirm-breach' })
    expect(declareWar(diplomacy, 1, 2, { confirmBreach: true }).war?.broken).toEqual(['trade'])
    expect(relationship(diplomacy, 2, 1)).toBe(-43)
    expect(relationship(diplomacy, 3, 1)).toBe(-10)
    advanceDiplomacy(diplomacy, 6)
    expect(relationship(diplomacy, 2, 1)).toBe(-47)
  })

  it('supports independent trade treaties through notice and keeps one alliance and one offer per pair', () => {
    const diplomacy = createDiplomacy([1, 2, 3])
    agree(diplomacy, 1, 2, 'trade')
    expect(offerAgreement(diplomacy, 2, 1, 'passage').reason).toBe('already-offered')
    advanceDiplomacy(diplomacy, 2)
    agree(diplomacy, 2, 1, 'passage')
    expect(notifyTreatyTermination(diplomacy, 1, 2, 'trade').ok).toBe(true)
    expect(notifyTreatyTermination(diplomacy, 2, 1, 'passage').ok).toBe(true)
    advanceDiplomacy(diplomacy, 3)
    expect(treatyPartner(diplomacy, 2, 'trade')).toBe(1)
    agree(diplomacy, 1, 3, 'trade')
    expect(treatyPartners(diplomacy, 1, 'trade')).toEqual([2, 3])
    const attitude = relationship(diplomacy, 1, 2)
    expect(tradePayout(diplomacy, 1, { 1: 1, 2: 1, 3: 1 }).bonus).toBe(16)
    expect(tradePayout(diplomacy, 1, { 1: 1, 2: 0, 3: 1 }).bonus).toBe(8)
    expect(relationship(diplomacy, 1, 2)).toBe(attitude + 4)
    expect(relationship(diplomacy, 1, 3)).toBe(4)
    expect(canEnterLand(diplomacy, 1, 2)).toBe(true)
    advanceDiplomacy(diplomacy, 4)
    expect(canEnterLand(diplomacy, 1, 2)).toBe(false)
    expect(canEnterLand(diplomacy, 1, null)).toBe(true)
    expect(hasTreaty(diplomacy, 1, 2, 'trade')).toBe(false)
    expect(treatyPartners(diplomacy, 1, 'trade')).toEqual([3])
    expect(offerAgreement(diplomacy, 1, 3, 'trade').reason).toBe('already-active')
    agree(diplomacy, 1, 2, 'alliance')
    expect(offerAgreement(diplomacy, 1, 3, 'alliance').reason).toBe('partner-taken')
  })

  it('upholds truces and opens peace without creating a second goodwill award', () => {
    const diplomacy = createDiplomacy([1, 2])
    expect(offerAgreement(diplomacy, 1, 2, 'alliance').reason).toBe('too-few-factions')
    advanceDiplomacy(diplomacy, 6)
    expect(declareWar(diplomacy, 1, 2).ok).toBe(true)
    agree(diplomacy, 1, 2, 'truce')
    advanceDiplomacy(diplomacy, 8)
    expect(declareWar(diplomacy, 2, 1).reason).toBe('war-protected')
    expect(diplomaticStatus(diplomacy, 1, 2)).toBe('truce')
    advanceDiplomacy(diplomacy, 9)
    expect(diplomaticStatus(diplomacy, 1, 2)).toBe('peace')
    expect(relationship(diplomacy, 1, 2)).toBe(10)
    advanceDiplomacy(diplomacy, 10)
    expect(relationship(diplomacy, 1, 2)).toBe(0)
    expect(declareWar(diplomacy, 2, 1).ok).toBe(true)
    agree(diplomacy, 2, 1, 'peace')
    expect(declareWar(diplomacy, 1, 2).reason).toBe('war-protected')
    advanceDiplomacy(diplomacy, 11)
    expect(declareWar(diplomacy, 1, 2).ok).toBe(true)
  })

  it('resumes a serialized call once and omits a second chain of alliances', () => {
    const diplomacy = createDiplomacy([1, 2, 3, 4])
    agree(diplomacy, 1, 4, 'alliance')
    agree(diplomacy, 2, 3, 'alliance')
    expect(declareWar(diplomacy, 1, 2).alliance).toBe('available')
    const loaded: DiplomacyState = JSON.parse(JSON.stringify(diplomacy))
    const { id } = loaded.pending!
    expect(answerAllianceCall(loaded, 2, id, true).ok).toBe(true)
    expect(answerAllianceCall(loaded, 3, id, true).ok).toBe(true)
    expect(answerAllianceCall(loaded, 3, id, true).ok).toBe(false)
    expect(diplomaticStatus(loaded, 3, 1)).toBe('war')
    expect(relationship(loaded, 2, 3)).toBe(30)
    expect(diplomaticStatus(loaded, 4, 3)).toBe('peace')
    expect(loaded.pending).toBeNull()
  })

  it('breaks only the alliance on refusal and renews blockade memories per port', () => {
    const diplomacy = createDiplomacy([1, 2, 3])
    agree(diplomacy, 2, 3, 'alliance')
    advanceDiplomacy(diplomacy, 2)
    agree(diplomacy, 2, 3, 'trade')
    declareWar(diplomacy, 1, 2)
    const { id } = diplomacy.pending!
    answerAllianceCall(diplomacy, 2, id, true)
    answerAllianceCall(diplomacy, 3, id, false)
    expect(getDiplomaticPair(diplomacy, 2, 3)?.treaties.map(({ kind }) => kind)).toEqual(['trade'])
    expect(relationship(diplomacy, 2, 3)).toBe(-35)
    recordBlockade(diplomacy, 2, 1, 'P02', 'a')
    advanceDiplomacy(diplomacy, 3)
    recordBlockade(diplomacy, 2, 1, 'P02', 'b')
    recordBlockade(diplomacy, 2, 1, 'P03', 'c')
    recordCapture(diplomacy, 2, 1, 'd')
    recordCapture(diplomacy, 2, 1, 'd')
    expect(relationship(diplomacy, 2, 1)).toBe(-25 - 16 - 12)
    advanceDiplomacy(diplomacy, 6)
    expect(relationship(diplomacy, 2, 1)).toBe(-25 - 12)
  })

  it('scores agreements against a visible snapshot and penalizes the ten-city leader', () => {
    const diplomacy = createDiplomacy([1, 2, 3])
    const openPorts = { 1: 1, 2: 1 }
    expect(evaluateAgreement(diplomacy, 2, 1, 'trade', { openPorts }).score).toBe(18)
    expect(evaluateAgreement(diplomacy, 2, 1, 'trade').score).toBe(-8)
    agree(diplomacy, 2, 1, 'trade')
    for (const round of [1, 2, 3]) {
      advanceDiplomacy(diplomacy, round)
      tradePayout(diplomacy, 2, openPorts)
    }
    expect(evaluateAgreement(diplomacy, 2, 1, 'nonaggression').accepted).toBe(true)
    expect(evaluateAgreement(diplomacy, 2, 1, 'nonaggression', { otherCities: 10 }).score).toBe(-15)
  })
})
