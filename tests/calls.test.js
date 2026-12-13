// Calls: ringing, answering, declining and hanging up, with stand-in phones (the browser test uses real WebRTC).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNestService } from '../src/services/nest-service.js';
import { createMemoryCloud, memoryKeystore } from '../src/services/memory-transport.js';
import { createCalls } from '../src/services/calls.js';

// A stand-in RTCPeerConnection: "connects" once it has both an offer and an answer.
class FakePeer extends EventTarget {
  constructor() { super(); this.iceGatheringState = 'complete'; this.signalingState = 'stable'; this.connectionState = 'new'; this.tracks = []; }
  addTrack(t) { this.tracks.push(t); }
  async createOffer() { return { type: 'offer', sdp: 'v=0 offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'v=0 answer' }; }
  async setLocalDescription(d) { this.localDescription = d; this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable'; this.check(); }
  async setRemoteDescription(d) { this.remoteDescription = d; this.signalingState = d.type === 'offer' ? 'have-remote-offer' : 'stable'; this.check(); }
  check() {
    if (this.localDescription && this.remoteDescription && this.connectionState !== 'connected') {
      this.connectionState = 'connected';
      queueMicrotask(() => { this.ontrack?.({ streams: ['remote-stream'] }); this.onconnectionstatechange?.(); });
    }
  }
  close() { this.connectionState = 'closed'; }
}
const fakeMedia = async () => ({ getTracks: () => [{ stop() {}, enabled: true }], getAudioTracks: () => [], getVideoTracks: () => [] });
const tick = () => new Promise(r => setTimeout(r, 30));

async function family(n = 2) {
  const cloud = createMemoryCloud();
  const dev = who => createNestService({ transport: cloud.server(who), keystore: memoryKeystore() });
  const mom = dev('mom'), dad = dev('dad');
  await mom.createNest({ name: 'Test Nest', profile: { name: 'Mom' } });
  await dad.acceptInvite(await mom.createInvite('parent'));
  const people = [mom, dad];
  if (n > 2) { const k = await mom.createKidLogin('kid.one'); const kid = dev(k.kidId); await kid.openNest(k.nestId); people.push(kid); }
  for (const d of people) await d.openNest(mom.nest.id);
  const phones = people.map(svc => {
    const calls = createCalls(svc, { Peer: FakePeer, getMedia: fakeMedia, gatherMs: 5, notify: false });
    svc.subscribe('Signal', s => calls.handle(s));
    return calls;
  });
  return { cloud, people, phones };
}

test('a 1:1 call: ring, answer, connect, hang up; the signals are cleaned up', async () => {
  const { cloud, phones: [mom, dad], people } = await family();
  await mom.start('video', [people[1].me.id]);
  await tick();
  assert.equal(dad.current.status, 'ringing');
  assert.equal(dad.current.kind, 'video');
  await dad.accept(); await tick(); await tick();
  assert.equal(mom.current.status, 'live'); assert.equal(dad.current.status, 'live');
  assert.equal([...dad.current.peers.values()][0].stream, 'remote-stream');
  const stored = JSON.stringify([...cloud.tables.Signal.values()]);
  assert.ok(!stored.includes('v=0'), 'offers and answers are end-to-end encrypted');
  await mom.hangUp(); await tick();
  assert.equal(mom.current, null); assert.equal(dad.current, null, 'the other side ends too');
  await tick();
  assert.equal([...cloud.tables.Signal.values()].filter(s => s.owner === people[0].me.id).length, 0, 'my signals are removed');
});

test('declining, and calling someone who is already in a call', async () => {
  const { phones: [mom, dad, kid], people } = await family(3);
  const ends = [];
  await mom.start('voice', [people[1].me.id]); await tick();
  await dad.decline(); await tick();
  assert.equal(mom.current, null);
  // Dad is on a call with the kid; Mom calls Dad: she hears he's busy, their call carries on.
  await kid.start('voice', [people[1].me.id]); await tick(); await dad.accept(); await tick(); await tick();
  assert.equal(dad.current.status, 'live');
  await mom.start('voice', [people[1].me.id]); await tick(); await tick();
  assert.equal(mom.current, null);
  assert.equal(dad.current.status, 'live', 'the busy call isn’t touched');
  void ends;
});

test('a family call: everyone connects to everyone', async () => {
  const { phones: [mom, dad, kid], people } = await family(3);
  await mom.start('video', [people[1].me.id, people[2].me.id]); await tick();
  await dad.accept(); await tick(); await tick();
  await kid.accept(); await tick(); await tick(); await tick();
  for (const p of [mom, dad, kid]) assert.equal(p.current.peers.size, 2, 'connected to the two others');
  await kid.hangUp(); await tick(); await tick();
  assert.equal(mom.current.peers.size, 1); assert.equal(mom.current.status, 'live', 'the others stay on');
});
