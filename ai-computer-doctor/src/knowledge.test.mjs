import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnoseOffline } from './knowledge.js';

test('offline guide matches common user descriptions', () => {
  assert.equal(diagnoseOffline('My laptop is running very slow').title, 'Computer feels slow or freezes');
  assert.equal(diagnoseOffline('my headphones have no sound').title, 'No sound from speakers or headphones');
  assert.equal(diagnoseOffline('Bluetooth mouse will not pair').title, 'Bluetooth device will not connect');
});

test('unrecognized description returns safe generic steps', () => {
  const answer = diagnoseOffline('Something unusual happened');
  assert.equal(answer.source, 'offline');
  assert.equal(answer.title, 'A few safe checks to get started');
  assert.ok(answer.steps.length > 0);
});

test('empty descriptions do not throw', () => {
  assert.equal(diagnoseOffline('').source, 'offline');
});
