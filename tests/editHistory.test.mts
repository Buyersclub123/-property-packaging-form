import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldLabel, filterHistory, plainPairs, plainValue, sydneyDate, type HistoryRow } from '../src/lib/editHistory.ts';

test('values show in plain words', () => {
  assert.equal(plainValue('property', 'construction_stage', 'preba'), 'Pre-BA');
  assert.equal(plainValue('property', 'construction_stage', 'tiling__lockup'), 'Tiling / Lock-up');
  assert.equal(plainValue('property', 'construction_stage_change_date', '2026-12-14T00:00:00.000Z'), '14 Dec 2026');
  assert.equal(plainValue('opportunity', 'confirmedSettlementDate', '2026-01-05'), '5 Jan 2026');
  assert.equal(plainValue('opportunity', 'buildDepositPaid', ''), '(blank)');
  assert.equal(plainValue('property', 'construction_stage', '(unknown)'), '(not recorded)');
  assert.match(plainPairs('status 04_settled, status_change_date 2026-12-08'), /8 Dec 2026/);
});

test('fields are marked Opp\' or Prop\' Recd\'', () => {
  assert.equal(fieldLabel('opportunity', 'latestStatusUpdate'), "Opp' Latest Status Update");
  assert.equal(fieldLabel('opportunity', 'opp_settlement_confirmed'), "Opp' Settlement Confirmed");
  assert.match(fieldLabel('property', 'construction_stage'), /^Prop' Recd' /);
});

test('dates are Sydney dates, including daylight saving', () => {
  assert.equal(sydneyDate('2026-12-14T13:30:00.000Z'), '2026-12-15');
  assert.equal(sydneyDate('2026-06-14T13:30:00.000Z'), '2026-06-14');
});

const row = (over: Partial<HistoryRow>): HistoryRow => ({
  key: 'k', at: '2026-12-14T05:48:19.000Z', who: 'Julie Liu', whoEmail: 'julie.l@buyersclub.com.au', automation: null,
  opportunityId: 'opp1', recordId: '6a7d136f1de4a1a336605ef6', opportunityName: 'Bridget Martin & Michael Kleinman PERS IP3',
  propertyAddress: 'Lot 25, Howards Crossing Howard QLD 4659', object: 'opportunity', field: "Opp' Build Deposit Paid",
  oldValue: '(blank)', newValue: 'Yes', report: 'Howards Crossing NEW', repeat: false, ...over,
});

test('filters', () => {
  const rows = [row({}), row({ key: 'r', repeat: true }), row({ key: 'o', opportunityId: 'opp2', opportunityName: 'Someone Else', propertyAddress: '1 Other St', recordId: '6a5f1bd339dd6af0ed899022', who: 'Fathima Rahim' })];
  assert.equal(filterHistory(rows, {}).length, 2, 'repeat saves hidden by default');
  assert.equal(filterHistory(rows, { showRepeats: true }).length, 3);
  assert.equal(filterHistory(rows, { opportunity: 'bridget' }).length, 1);
  assert.equal(filterHistory(rows, { address: 'howards' }).length, 1);
  assert.equal(filterHistory(rows, { recordId: '6a5f1bd339dd6af0ed899022' }).length, 1);
  assert.equal(filterHistory(rows, { opportunityId: 'opp2' }).length, 1);
  assert.equal(filterHistory(rows, { person: 'Fathima Rahim' }).length, 1);
  assert.equal(filterHistory(rows, { from: '2026-12-15' }).length, 0);
  assert.equal(filterHistory(rows, { from: '2026-12-14', to: '2026-12-14' }).length, 2);
});
