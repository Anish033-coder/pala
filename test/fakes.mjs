// In-memory stand-ins for DynamoDB, WhatsApp, Step Functions and S3, with the
// same methods the handlers call, so handler logic is tested without AWS.

export class FakeStore {
  constructor() {
    this.farmers = new Map();
    this.phones = new Map();
    this.nights = new Map(); // `${farmerId}|${nightKey}` -> item
    this.tokens = new Map(); // `${farmerId}|${kind}` -> token
    this.seen = new Set();
    this.calls = [];
    this.n = 0;
  }
  addFarmer(f) {
    this.farmers.set(f.id, { ...f });
    if (f.phone) this.phones.set(f.phone, f.id);
    return this.farmers.get(f.id);
  }
  async getFarmer(id) {
    return this.farmers.get(id) ?? null;
  }
  async getFarmerByPhone(phone) {
    const id = this.phones.get(phone);
    return id ? this.farmers.get(id) : null;
  }
  async listFarmers() {
    return [...this.farmers.values()];
  }
  async listActiveFarmers() {
    return [...this.farmers.values()].filter((f) => f.status === 'active' && Number.isFinite(f.lat));
  }
  async createFarmer({ phone, nowIso }) {
    const id = `f${++this.n}`;
    const label = 'ABCDEFG'[this.farmers.size];
    return this.addFarmer({ id, label, phone, status: 'pending', createdAt: nowIso, lastInboundAt: nowIso });
  }
  async updateFarmer(id, fields) {
    Object.assign(this.farmers.get(id), fields);
  }
  async deleteFarmer(farmer) {
    this.farmers.delete(farmer.id);
    this.phones.delete(farmer.phone);
    for (const k of [...this.nights.keys()]) if (k.startsWith(`${farmer.id}|`)) this.nights.delete(k);
    for (const k of [...this.tokens.keys()]) if (k.startsWith(`${farmer.id}|`)) this.tokens.delete(k);
    return 1;
  }
  async putNight(farmerId, nightKey, item) {
    this.nights.set(`${farmerId}|${nightKey}`, { farmerId, SK: nightKey, ...item });
  }
  async getNight(farmerId, nightKey) {
    return this.nights.get(`${farmerId}|${nightKey}`) ?? null;
  }
  async updateNight(farmerId, nightKey, fields) {
    const k = `${farmerId}|${nightKey}`;
    this.nights.set(k, { ...(this.nights.get(k) ?? { farmerId, SK: nightKey }), ...fields });
  }
  async logMessage(farmerId, nightKey, entry) {
    const k = `${farmerId}|${nightKey}`;
    const n = this.nights.get(k) ?? { farmerId, SK: nightKey };
    n.messages = [...(n.messages ?? []), entry];
    this.nights.set(k, n);
  }
  async listLiveNights() {
    return [...this.nights.values()].filter((n) => n.SK.startsWith('NIGHT#'));
  }
  async putToken(farmerId, kind, t) {
    this.calls.push(['putToken', kind]);
    const old = this.tokens.get(`${farmerId}|${kind}`);
    const openLive = old && String(old.nightKey).startsWith('NIGHT#') && old.expiresAt * 1000 > t.nowMs;
    if (!String(t.nightKey).startsWith('NIGHT#') && openLive) {
      const e = new Error(`a live ${kind} question is open for this farmer`);
      e.name = 'LiveQuestionPending';
      throw e;
    }
    this.tokens.set(`${farmerId}|${kind}`, { SK: `TOKEN#${kind}`, ...t, expiresAt: Math.floor(t.nowMs / 1000) + t.ttlSeconds });
  }
  async openQuestions(farmerId, nowMs) {
    const live = (kind) => {
      const t = this.tokens.get(`${farmerId}|${kind}`);
      return t && t.expiresAt * 1000 > nowMs ? t : null;
    };
    const tap = live('TAP');
    const morning = live('MORNING');
    return { tapDate: tap?.date ?? null, morningDate: morning?.date ?? null, tap, morning };
  }
  async takeTokenFor(farmerId, kind, { date, sentBy } = {}) {
    const k = `${farmerId}|${kind}`;
    const t = this.tokens.get(k);
    if (!t) return {};
    const createdAt = t.createdAt ?? new Date(t.nowMs).toISOString();
    if ((date && t.date !== date) || (sentBy && createdAt > sentBy)) return { stale: true };
    this.tokens.delete(k);
    return { token: t };
  }
  async takeToken(farmerId, kind) {
    const k = `${farmerId}|${kind}`;
    const t = this.tokens.get(k) ?? null;
    this.tokens.delete(k);
    return t;
  }
  async claimMessage(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }
  async releaseMessage(id) {
    this.seen.delete(id);
  }
}

export class FakeMessenger {
  constructor({ failWith } = {}) {
    this.sent = [];
    this.failWith = failWith;
  }
  async sendText(to, text) {
    this.sent.push({ to, type: 'text', text });
    return { id: `out${this.sent.length}` };
  }
  async sendButtons(to, msg) {
    if (this.failWith) throw this.failWith;
    this.sent.push({ to, type: 'buttons', body: msg.body, buttons: msg.buttons.map((b) => b.id), kind: msg.kind });
    return { id: `out${this.sent.length}` };
  }
  async sendTemplate(to, t) {
    this.sent.push({ to, type: 'template', name: t.name });
    return { id: `out${this.sent.length}` };
  }
  async uploadMedia() {
    return 'MEDIA1';
  }
  async sendAudio(to, mediaId, opts) {
    this.sent.push({ to, type: 'audio', mediaId, voice: opts?.voice });
    return { id: `out${this.sent.length}` };
  }
}

export function fakeSfn() {
  const s = { successes: [], started: [], existing: new Set() };
  s.sendTaskSuccess = async (taskToken, output) => {
    s.successes.push({ taskToken, output });
  };
  s.startExecution = async (name, input) => {
    if (s.existing.has(name)) {
      const e = new Error('exists');
      e.name = 'ExecutionAlreadyExists';
      throw e;
    }
    s.existing.add(name);
    s.started.push({ name, input });
  };
  return s;
}

export function fakeBlobs() {
  const b = { objects: new Map(), order: [] };
  b.put = async (key, body) => {
    b.objects.set(key, body);
    b.order.push(key);
  };
  b.getText = async (key) => b.objects.get(key) ?? null;
  return b;
}

export const quietLogger = { info() {}, warn() {}, error() {}, debug() {}, addContext() {}, appendKeys() {} };

export function fakeDeps(over = {}) {
  return {
    logger: quietLogger,
    now: () => Date.UTC(2026, 11, 17, 11, 30), // 17:00 IST
    store: new FakeStore(),
    messenger: new FakeMessenger(),
    sfn: fakeSfn(),
    blobs: fakeBlobs(),
    secret: { appSecret: 'app-secret', verifyToken: 'verify-me', phoneNumberId: 'PN1', accessToken: 'T' },
    polly: { send: async () => ({ AudioStream: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) } }) },
    ...over,
  };
}
