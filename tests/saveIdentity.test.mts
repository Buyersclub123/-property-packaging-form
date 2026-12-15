import test from 'node:test';
import assert from 'node:assert/strict';
import { saveIdentityError, validateUserEmail, SHARED_MAILBOXES } from '../src/lib/userAuth.ts';

test('saves need a Cloudflare login email from a named person', () => {
  assert.match(saveIdentityError(null) ?? '', /Google login could not be confirmed/);
  assert.match(saveIdentityError('finance@buyersclub.com.au') ?? '', /shared mailbox/);
  assert.match(saveIdentityError(' Property@BuyersClub.com.au ') ?? '', /shared mailbox/);
  assert.equal(saveIdentityError('fathima.r@buyersclub.com.au'), null);
  assert.equal(saveIdentityError('test.1@buyersclub.com.au'), null);
  assert.equal(saveIdentityError('lb@buyersclub.com.au'), null);
});

test('the 15 shared mailboxes (plus the old properties@ name) are refused by the email box', () => {
  assert.equal(SHARED_MAILBOXES.length, 16);
  for (const e of SHARED_MAILBOXES) assert.equal(validateUserEmail(e).isValid, false, e);
  assert.equal(validateUserEmail('test.2@buyersclub.com.au').isValid, true);
});
