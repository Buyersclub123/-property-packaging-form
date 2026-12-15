import test from 'node:test';
import assert from 'node:assert/strict';
import { fuzzyMatch } from '../src/lib/fuzzySearch.ts';
import { STREET_TYPE_FULL_NAME } from '../src/lib/streetTypes.ts';

const address = 'Lot 2, 28 Daniel St, Elizabeth Park SA 5113';
const deal = 'Bridget Martin & Michael Kleinman PERS IP3';

test('commas, capitals and punctuation do not matter', () => {
  assert.ok(fuzzyMatch(address, 'Lot 2 28 Daniel St, Elizabeth Park SA 5113'));
  assert.ok(fuzzyMatch(address, 'lot 2 28 daniel st elizabeth park'));
  assert.ok(fuzzyMatch(deal, 'Bridget Martin Michael'));
});

test('words in any order, part-typed', () => {
  assert.ok(fuzzyMatch(deal, 'kleinman bridget'));
  assert.ok(fuzzyMatch(address, 'elizabeth daniel'));
  assert.ok(fuzzyMatch(deal, 'klein'));
  assert.ok(fuzzyMatch(address, 'lot2'));
});

test('small typos still match', () => {
  assert.ok(fuzzyMatch(deal, 'kleinmann'));
  assert.ok(fuzzyMatch(deal, 'brigdet'));
  assert.ok(fuzzyMatch(address, 'elizabth park'));
});

test('street types match their short forms both ways', () => {
  assert.ok(fuzzyMatch(address, '28 Daniel Street'));
  assert.ok(fuzzyMatch('Lot 17, Gladstone Avenue Henley Brook WA 6055', 'gladstone av'));
  assert.ok(fuzzyMatch('Lot 17, Gladstone Avenue Henley Brook WA 6055', 'gladstone ave'));
  assert.ok(fuzzyMatch('Lot 924, Whitby Av Morwell VIC 3840', 'whitby avenue'));
  assert.ok(fuzzyMatch('Lot 157, 16 Cedar Cr Norlane VIC 3214', 'cedar crescent'));
  assert.ok(fuzzyMatch('Lot 157, 16 Cedar Cr Norlane VIC 3214', 'cedar cres'));
  assert.ok(fuzzyMatch('Lot 88, Evi Cct Pialba QLD 4655', 'evi circuit'));
  assert.ok(fuzzyMatch('35 Mennock App Baldivis WA 6171', 'mennock approach'));
  assert.ok(fuzzyMatch('Lot 847, Seabound Cresent Two Rocks WA 6037', 'seabound cr'));
  assert.ok(fuzzyMatch('Lot 47, Smith Right of Way Mariginiup WA 6078', 'smith rofw'));
  assert.ok(fuzzyMatch('Bundaberg Nth QLD', 'bundaberg north'));
  assert.ok(fuzzyMatch('Lot 1, Stanley St', 'stan'), 'part-typed words still match');
  assert.ok(Object.keys(STREET_TYPE_FULL_NAME).length > 200);
});

test('different words do not match', () => {
  assert.ok(!fuzzyMatch(deal, 'smith'));
  assert.ok(!fuzzyMatch(address, 'Lot 3 Daniel'));
  assert.ok(!fuzzyMatch(address, 'angle vale'));
  assert.ok(!fuzzyMatch(address, 'daniel road'));
  assert.ok(fuzzyMatch(address, ''));
});
