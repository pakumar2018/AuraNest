// Voice and video calls, phone to phone (WebRTC), for up to 4 people.
//
// - Sound and video go straight between the phones, encrypted by WebRTC (DTLS-SRTP). They never pass through AWS.
// - Setting a call up needs a few small notes ("signals") between the phones: ring, join, offer, answer, leave.
//   They travel as Signal records, end-to-end encrypted with the Family key like everything else. The offer and
//   answer carry each phone's encryption fingerprint, and because nobody outside the Nest can read or change
//   them, nobody in the middle (not even our server) can slip into a call.
// - Direct connections only (STUN, no relay): a call that can't connect directly says so.
// - Everyone in a call connects to everyone else ("mesh"); of each pair, the one with the smaller id makes the offer.

export const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const RING_MS = 45_000, FRESH_MS = 60_000;

export function createCalls(svc, {
  Peer = globalThis.RTCPeerConnection,
  getMedia = c => navigator.mediaDevices.getUserMedia(c),
  iceServers = ICE_SERVERS, gatherMs = 2500, onChange = () => {}, notify = true,
} = {}) {
  let call = null;          // { id, kind, from, to, status: 'calling'|'ringing'|'live'|'ended', joined:Set, peers:Map, local, startedAt, note }
  const mine = [];          // my Signal record ids, removed after the call
  const me = () => svc.me.id;
  const changed = () => onChange(call);

  async function signal(type, extra = {}) {
    const r = await svc.send('Signal', { vis: 'family', data: { type, callId: call.id, kind: call.kind, at: Date.now(), ...extra } });
    mine.push(r.id);
  }

  // The SDP once the phone has found its network routes (no trickling: one offer, one answer).
  async function gathered(pc) {
    if (pc.iceGatheringState !== 'complete') {
      await new Promise(res => {
        const t = setTimeout(res, gatherMs);
        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
      });
    }
    return pc.localDescription.sdp;
  }

  function peer(id) {
    let p = call.peers.get(id);
    if (p) return p;
    const pc = new Peer({ iceServers });
    p = { id, pc, stream: null, state: 'connecting' };
    call.peers.set(id, p);
    for (const track of call.local?.getTracks() ?? []) pc.addTrack(track, call.local);
    pc.ontrack = e => { p.stream = e.streams[0] ?? new MediaStream([e.track]); changed(); };
    pc.onconnectionstatechange = () => {
      p.state = pc.connectionState;
      if (pc.connectionState === 'connected' && call.status !== 'live') { call.status = 'live'; call.startedAt ??= Date.now(); }
      if (pc.connectionState === 'failed') call.note = 'A direct connection wasn’t possible on this network. Try Wi-Fi.';
      changed();
    };
    return p;
  }

  async function offerTo(id) {
    const p = peer(id);
    await p.pc.setLocalDescription(await p.pc.createOffer());
    await signal('offer', { to: id, sdp: await gathered(p.pc) });
  }

  async function startMedia(kind) {
    try { return await getMedia(kind === 'video' ? { audio: true, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } } : { audio: true, video: false }); }
    catch (e) { throw new Error(e?.name === 'NotAllowedError' ? 'Aura Nest needs your microphone' + (kind === 'video' ? ' and camera' : '') + ' for calls. Allow them in your browser settings.' : 'Your microphone or camera couldn’t be started.'); }
  }

  function end(note) {
    if (!call) return;
    for (const p of call.peers.values()) try { p.pc.close(); } catch { /* closed */ }
    for (const t of call.local?.getTracks() ?? []) t.stop();
    call.status = 'ended'; call.note = note ?? call.note; changed();
    const ids = mine.splice(0);
    for (const id of ids) svc.remove('Signal', id).catch(() => {});
    clearTimeout(call.timer);
    call = null;
  }

  return {
    get current() { return call; },

    // Call one person (or up to 3 for a family call).
    async start(kind, to) {
      if (call) throw new Error('You’re already in a call');
      if (!to.length || to.length > 3) throw new Error('A call is for up to 4 people');
      const local = await startMedia(kind);
      call = { id: globalThis.crypto.randomUUID(), kind, from: me(), to, status: 'calling', joined: new Set([me()]), peers: new Map(), local, declined: new Set() };
      changed();
      await signal('ring', { to });
      await signal('join');
      if (notify) svc.call('notify', { nestId: svc.nest.id, kind: 'call', to }).catch(() => {});
      call.timer = setTimeout(() => { if (call && !call.peers.size) { signal('leave').catch(() => {}); end('No answer'); } }, RING_MS);
      return call;
    },

    async accept() {
      if (call?.status !== 'ringing') return;
      call.local = await startMedia(call.kind);
      call.status = 'connecting'; call.joined.add(me()); changed();
      await signal('join');
      for (const id of call.joined) if (id !== me() && me() < id) await offerTo(id);
    },

    async decline() {
      if (call?.status !== 'ringing') return;
      await signal('decline', { to: [call.from] });
      end();
    },

    async hangUp() {
      if (!call) return;
      await signal('leave').catch(() => {});
      end('Call ended');
    },

    setMuted(muted) { for (const t of call?.local?.getAudioTracks() ?? []) t.enabled = !muted; changed(); },
    setCamera(on) { for (const t of call?.local?.getVideoTracks() ?? []) t.enabled = on; changed(); },

    // Every Signal record from the Nest comes through here (store.js subscribes).
    async handle(s) {
      const d = s.data, from = s.author;
      if (!d?.callId || from === me() || Date.now() - new Date(s.createdAt) > FRESH_MS) return;
      if (d.type === 'ring' && d.to?.includes(me())) {
        if (call) { // busy: say so, without touching the current call
          const r = await svc.send('Signal', { vis: 'family', data: { type: 'decline', callId: d.callId, to: [from], busy: true, at: Date.now() } });
          setTimeout(() => svc.remove('Signal', r.id).catch(() => {}), FRESH_MS);
          return;
        }
        call = { id: d.callId, kind: d.kind === 'video' ? 'video' : 'voice', from, to: d.to, status: 'ringing', joined: new Set([from]), peers: new Map(), local: null, declined: new Set() };
        call.timer = setTimeout(() => { if (call?.status === 'ringing') end('Missed call'); }, RING_MS);
        changed();
        return;
      }
      if (!call || d.callId !== call.id) return;
      if (d.type === 'join') {
        call.joined.add(from); changed();
        if (call.local && me() < from && !call.peers.has(from)) await offerTo(from);
      } else if (d.type === 'offer' && d.to === me() && call.local) {
        const p = peer(from);
        await p.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        await signal('answer', { to: from, sdp: await gathered(p.pc) });
      } else if (d.type === 'answer' && d.to === me()) {
        const p = call.peers.get(from);
        if (p && p.pc.signalingState === 'have-local-offer') await p.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
      } else if (d.type === 'decline' && d.to?.includes(me())) {
        call.declined.add(from);
        if (call.from === me() && call.to.every(id => call.declined.has(id))) { signal('leave').catch(() => {}); end(d.busy ? 'They’re in another call' : 'Busy right now'); }
        else changed();
      } else if (d.type === 'leave') {
        call.joined.delete(from);
        const p = call.peers.get(from);
        if (p) { try { p.pc.close(); } catch { /* closed */ } call.peers.delete(from); }
        if (call.status === 'ringing' && from === call.from) end('Missed call');
        else if (call.status !== 'calling' && call.joined.size <= 1) end('Call ended');
        else changed();
      }
    },
  };
}
