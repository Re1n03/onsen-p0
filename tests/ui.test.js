/**
 * tests/ui.test.js — 界面稳定性检查（假 DOM，不需要浏览器）
 *
 * 目的：
 *  1. 连续 render 3 次后，所有可交互元素还是同一个节点（引用相等）；
 *  2. 倍速按钮在任意倍速下都能点击切换；
 *  3. 点击已占用投料槽会弹出「这个槽位还在生效中」；
 *  4. 提示条 2 秒后消失（setTimeout 收到 2000）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grantExp } from '../src/player.js';
import { buildHouse } from '../src/actions.js';

// ---------------- 最小假 DOM ----------------
class FakeElement {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.className = '';
    this.hidden = false;
    this.textContent = '';
    this.style = {};
    this.value = '';
    this._innerHTML = '';
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    this.children = [];
  }

  get innerHTML() {
    return this._innerHTML;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  // 只支持 '[data-action]'：从点击目标向上找带 data-action 的祖先
  closest(selector) {
    if (selector !== '[data-action]') return null;
    let node = this;
    while (node) {
      if (node.dataset && node.dataset.action) return node;
      node = node.parentNode;
    }
    return null;
  }
}

const elements = new Map();
for (const id of [
  'hud', 'speed-buttons', 'pool-state', 'slots', 'seat-cards', 'queue', 'tray',
  'inventory', 'shop', 'overlay', 'report', 'toast', 'seed', 'run-buttons', 'pool-actions',
]) {
  elements.set(id, new FakeElement('div'));
}

let documentClickHandler = null;
globalThis.document = {
  getElementById: (id) => elements.get(id) ?? null,
  createElement: (tag) => new FakeElement(tag),
  addEventListener: (type, handler) => {
    if (type === 'click') documentClickHandler = handler;
  },
};

const timeoutDelays = [];
globalThis.setInterval = () => 1;
globalThis.clearInterval = () => {};
globalThis.setTimeout = (fn, ms) => {
  timeoutDelays.push(ms);
  return timeoutDelays.length;
};
globalThis.clearTimeout = () => {};

// 假 DOM 就绪后再加载页面脚本
const ui = await import('../src/ui.js');

const click = (node) => ui.handleClick({ target: node });
const clickEl = (dataset) => {
  const node = new FakeElement('button');
  Object.assign(node.dataset, dataset);
  return node;
};

// ============================================================
// 1. 可交互元素在 render 之后引用不变
// ============================================================
test('连续 render 3 次后，可交互元素仍是同一批节点（引用相等）', () => {
  const snapshot = () => ({
    speed: [...ui.interactive.speedButtons],
    slots: ui.interactive.slots.map((entry) => entry.node),
    inventory: ui.interactive.inventoryButtons.map((entry) => entry.node),
    shop: [...ui.interactive.shopButtons],
    bubbles: ui.interactive.bubbles.map((entry) => entry.node),
    water: [ui.interactive.waterButton],
    close: [ui.interactive.closeButton],
    restart: [...ui.interactive.restartButtons],
  });

  const before = snapshot();
  ui.render();
  ui.render();
  ui.render();
  const after = snapshot();

  for (const key of Object.keys(before)) {
    assert.equal(after[key].length, before[key].length, `${key} 数量变了`);
    for (let index = 0; index < before[key].length; index += 1) {
      assert.equal(after[key][index], before[key][index], `${key}[${index}] 被重画替换了`);
    }
  }
});

// ============================================================
// 2. 任意倍速下，倍速按钮都能点击
// ============================================================
test('倍速按钮在任意倍速下都可点击切换', () => {
  const bySpeed = new Map(ui.interactive.speedButtons.map((button) => [Number(button.dataset.speed), button]));

  for (const target of [20, 1, 5, 1, 20, 5, 1]) {
    click(bySpeed.get(target));
    assert.equal(ui.getSpeed(), target, `切到 ×${target} 没生效`);
  }
});

// ============================================================
// 3. 点击已占用的投料槽 → 明确提示
// ============================================================
test('点击已占用投料槽 → 弹出「这个槽位还在生效中」', () => {
  const material = ui.interactive.inventoryButtons.find((entry) => entry.id === 'MAT_002');
  click(material.node);              // 选中 MAT_002
  const slot = ui.interactive.slots[0].node;

  click(slot);                       // 投入成功
  assert.equal(slot.className, 'slot filled');

  click(slot);                       // 再点已占用
  assert.equal(elements.get('toast').textContent, '这个槽位还在生效中');
  assert.equal(elements.get('toast').hidden, false);
  assert.equal(timeoutDelays.at(-1), 2000);
});

// ============================================================
// U1 遭遇 NPC 客人的候位名称与座位色带（纯函数）
// ============================================================
test('U1 候位名称与色带：遭遇 NPC 按 ENCOUNTERS 名称与个人区间', () => {
  assert.equal(ui.queueGuestName('ANT_FOREMAN'), '红魔蚁工头');
  assert.equal(ui.queueGuestName('GUEST_BONE_KING_GUARD'), '骨王近卫');
  assert.equal(ui.queueGuestName('NOT_A_GUEST'), 'NOT_A_GUEST');

  assert.deepEqual(ui.bandSegmentsFor({ race: 'CLERGY', guestId: 'APPRENTICE_PALADIN' }), [
    { zone: 'EXTREME', from: 0, to: 180 },
    { zone: 'UNCOMFORTABLE', from: 180, to: 340 },
    { zone: 'TOLERANT', from: 340, to: 400 },
    { zone: 'FAVORITE', from: 400, to: 450 },
    { zone: 'TOLERANT', from: 450, to: 480 },
    { zone: 'UNCOMFORTABLE', from: 480, to: 520 },
    { zone: 'EXTREME', from: 520, to: 1000 },
  ]);
});

// ============================================================
// 批 A（U2~U5）：HUD 只读展示与渲染安全
// ============================================================
function resetUi() {
  elements.get('seed').value = '1';
  click(ui.interactive.restartButtons[0]);
  return ui.getState();
}

function findHud(hudKey) {
  const walk = (node) => {
    if (node.dataset && node.dataset.hud === hudKey) return node;
    for (const child of node.children ?? []) {
      const hit = walk(child);
      if (hit) return hit;
    }
    return null;
  };
  return walk(elements.get('hud'));
}

function throwingRng(label) {
  const boom = () => {
    throw new Error(`${label} 不应在渲染路径被调用`);
  };
  return {
    getSeed: boom,
    nextUint32: boom,
    next: boom,
    nextInt: boom,
    chancePercent: boom,
    pick: boom,
    pickWeighted: boom,
  };
}

// ============================================================
// U2 玩家等级与经验条
// ============================================================
test('U2 玩家等级与经验条：教学日小字、进度计算、不读 expLog、真实 grantExp 升 2 级', () => {
  const state = resetUi();

  assert.equal(findHud('player-level').textContent, '玩家 Lv.1');
  assert.equal(findHud('player-exp-text').textContent, '0/60');
  assert.equal(findHud('player-exp-fill').style.width, '0%');
  assert.equal(findHud('teach-note').hidden, false);
  assert.equal(findHud('teach-note').textContent, '教学日不计经验');

  state.day = 4;
  ui.render();
  assert.equal(findHud('teach-note').hidden, true);

  state.playerExp = 30;
  ui.render();
  assert.equal(findHud('player-exp-text').textContent, '30/60');
  assert.equal(findHud('player-exp-fill').style.width, '50%');

  // 塞入明显错误的假 expGained，证明渲染不读 expLog
  state.expLog.push({
    type: 'expGained',
    at: 10,
    amount: 9999,
    source: 'guest',
    playerLevel: 10,
    playerExp: 9999,
  });
  ui.render();
  assert.equal(findHud('player-level').textContent, '玩家 Lv.1');
  assert.equal(findHud('player-exp-text').textContent, '30/60');
  assert.equal(findHud('player-exp-fill').style.width, '50%');

  // 经验超出升级所需时进度条夹紧到 100%
  state.playerExp = 90;
  ui.render();
  assert.equal(findHud('player-exp-text').textContent, '90/60');
  assert.equal(findHud('player-exp-fill').style.width, '100%');

  // 非整数百分比向下取整（55 * 100 / 60 = 91.67 → 91%）
  state.playerExp = 55;
  ui.render();
  assert.equal(findHud('player-exp-text').textContent, '55/60');
  assert.equal(findHud('player-exp-fill').style.width, '91%');

  // 真实 grantExp 升到 2 级
  state.playerExp = 0;
  const gained = grantExp(state, 60, 'guest', 0);
  assert.equal(gained.levels, 1);
  ui.render();
  assert.equal(findHud('player-level').textContent, '玩家 Lv.2');
  assert.equal(findHud('player-exp-text').textContent, '0/67');
  assert.equal(findHud('player-exp-fill').style.width, '0%');
});

// ============================================================
// U3 满级显示
// ============================================================
test('U3 满级：真实 grantExp 升至 30 级显示已满级与 100%，再入账 capped 后不变', () => {
  const state = resetUi();
  state.day = 4;
  state.playerLevel = 29;
  state.playerExp = 0;

  // 29 级未满级边界（needExp(29) = 242，100 * 100 / 242 = 41.32 → 41%）
  state.playerExp = 100;
  ui.render();
  assert.equal(findHud('player-level').textContent, '玩家 Lv.29');
  assert.equal(findHud('player-exp-text').textContent, '100/242');
  assert.equal(findHud('player-exp-fill').style.width, '41%');
  assert.equal(findHud('teach-note').hidden, true);
  state.playerExp = 0;

  grantExp(state, 99999, 'guest', 0);
  ui.render();

  assert.equal(findHud('player-level').textContent, '玩家 Lv.30');
  assert.equal(findHud('player-exp-text').textContent, '已满级');
  assert.equal(findHud('player-exp-fill').style.width, '100%');
  assert.equal(findHud('teach-note').hidden, true);

  const capped = grantExp(state, 100, 'guest', 1);
  assert.equal(capped.capped, true);
  ui.render();

  assert.equal(findHud('player-level').textContent, '玩家 Lv.30');
  assert.equal(findHud('player-exp-text').textContent, '已满级');
  assert.equal(findHud('player-exp-fill').style.width, '100%');
});

// ============================================================
// U4 馆等级显示
// ============================================================
test('U4 馆等级：1~5 级、undefined/null 回退馆 1、真实 buildHouse 升至馆 2', () => {
  const state = resetUi();

  for (const level of [1, 2, 3, 4, 5]) {
    state.houseLevel = level;
    ui.render();
    assert.equal(findHud('house-level').textContent, `馆 Lv.${level}`);
  }

  delete state.houseLevel;
  ui.render();
  assert.equal(findHud('house-level').textContent, '馆 Lv.1');

  state.houseLevel = null;
  ui.render();
  assert.equal(findHud('house-level').textContent, '馆 Lv.1');

  // 真实 buildHouse 流程
  const fresh = resetUi();
  fresh.playerLevel = 5;
  fresh.gold = 3000;
  fresh.inventory = { MAT_001: 1, MAT_002: 1, MAT_003: 1 };
  const built = buildHouse(fresh);
  assert.equal(built.ok, true);
  ui.render();
  assert.equal(findHud('house-level').textContent, '馆 Lv.2');
});

// ============================================================
// U5 渲染只读且不抽随机数
// ============================================================
test('U5 渲染只读且不抽随机数：种子不变、抛错桩不触发、state 序列化逐字相同', () => {
  const state = resetUi();
  state.playerLevel = 7;
  state.houseLevel = 3;
  state.queue = [
    { guestId: 'GUEST_BONE_KING_GUARD', enqueuedAt: 5 },
    { guestId: 'ANT_FOREMAN', enqueuedAt: 10 },
  ];
  state.expLog = [
    { type: 'expGained', at: 10, amount: 5, source: 'guest', playerLevel: 7, playerExp: 0 },
    { type: 'playerLevelUp', at: 20, level: 7 },
  ];

  // 甲：渲染前后随机流种子不变 + 状态序列化不变
  const rngSeedBefore = state.rng.getSeed();
  const visitSeedBefore = state.visitRng.getSeed();
  const jsonBefore = JSON.stringify(state);

  ui.render();

  assert.equal(elements.get('queue').textContent.includes('骨王近卫'), true);
  assert.equal(elements.get('queue').textContent.includes('红魔蚁工头'), true);
  assert.equal(state.rng.getSeed(), rngSeedBefore);
  assert.equal(state.visitRng.getSeed(), visitSeedBefore);
  assert.equal(JSON.stringify(state), jsonBefore);

  // 乙：替换为一调用就抛错的桩，连续 render 两次不得抛错
  const origRng = state.rng;
  const origVisitRng = state.visitRng;
  const origRandom = Math.random;
  state.rng = throwingRng('state.rng');
  state.visitRng = throwingRng('state.visitRng');
  Math.random = () => {
    throw new Error('Math.random 不应在渲染路径被调用');
  };
  try {
    ui.render();
    ui.render();
  } finally {
    state.rng = origRng;
    state.visitRng = origVisitRng;
    Math.random = origRandom;
  }

  assert.equal(state.rng.getSeed(), rngSeedBefore);
  assert.equal(state.visitRng.getSeed(), visitSeedBefore);
  assert.equal(JSON.stringify(state), jsonBefore);

  resetUi();
});

// ============================================================
// 批 C1a（U9~U12）：进入次日、连点保护与候位到访徽标
// ============================================================
function withIntervalSpy(fn) {
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const calls = [];
  globalThis.setInterval = (_cb, ms) => {
    calls.push(ms);
    return calls.length;
  };
  globalThis.clearInterval = () => {};
  try {
    return fn(calls);
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
}

// ============================================================
// U9 进入次日成功（真实流程）
// ============================================================
test('U9 进入次日成功：真实打烊后点 nextDayButton 进入第 2 天并重启计时', () => {
  const state = resetUi();
  click(ui.interactive.closeButton);
  assert.equal(state.closed, true);
  assert.equal(elements.get('overlay').hidden, false);

  const reportNode = elements.get('report');
  assert.equal(reportNode.children.includes(ui.interactive.nextDayButton), true);
  assert.equal(ui.interactive.nextDayButton.parentNode === reportNode, true);
  assert.equal(reportNode.children.includes(ui.interactive.restartButtons[1]), true);
  assert.equal(ui.interactive.restartButtons[1].parentNode === reportNode, true);

  withIntervalSpy((calls) => {
    click(ui.interactive.nextDayButton);

    assert.equal(state.day, 2);
    assert.equal(state.closed, false);
    assert.equal(state.time, 0);
    assert.equal(elements.get('overlay').hidden, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 1000);
  });
});

// ============================================================
// U10 未打烊点「进入次日」
// ============================================================
test('U10 未打烊点「进入次日」：提示 NOT_CLOSED、不重启计时、状态不变', () => {
  const state = resetUi();
  const beforeJson = JSON.stringify(state);

  withIntervalSpy((calls) => {
    click(ui.interactive.nextDayButton);

    assert.equal(elements.get('toast').textContent, '还没打烊，不能进入次日');
    assert.equal(elements.get('toast').hidden, false);
    assert.equal(state.day, 1);
    assert.equal(calls.length, 0);
    assert.equal(JSON.stringify(state), beforeJson);
  });
});

// ============================================================
// U11 连点保护
// ============================================================
test('U11 连点保护：打烊后连点两次「进入次日」只生效一次，第二次不抽随机数', () => {
  const state = resetUi();
  click(ui.interactive.closeButton);

  withIntervalSpy((calls) => {
    click(ui.interactive.nextDayButton);
    const beforeSecondJson = JSON.stringify(state);

    const origRng = state.rng;
    const origVisitRng = state.visitRng;
    state.rng = throwingRng('state.rng');
    state.visitRng = throwingRng('state.visitRng');
    try {
      click(ui.interactive.nextDayButton);
    } finally {
      state.rng = origRng;
      state.visitRng = origVisitRng;
    }

    assert.equal(state.day, 2);
    assert.equal(JSON.stringify(state), beforeSecondJson);
    assert.equal(elements.get('toast').textContent, '还没打烊，不能进入次日');
    assert.equal(calls.length, 1);
  });
});

// ============================================================
// U12 候位徽标与 isVisitorGuest
// ============================================================
test('U12 候位徽标：到访者带「（到访）」后缀、空队列无括号、isVisitorGuest 三态', () => {
  const state = resetUi();
  state.queue = [
    { guestId: 'GUEST_BONE_KING_GUARD', enqueuedAt: 0 },
    { guestId: 'ANT_FOREMAN', enqueuedAt: 0 },
  ];
  ui.render();
  assert.equal(elements.get('queue').textContent, '候位 2 / 3 人（骨王近卫、红魔蚁工头（到访））');

  state.queue = [];
  ui.render();
  assert.equal(elements.get('queue').textContent, '候位 0 / 3 人');

  assert.equal(ui.isVisitorGuest('ANT_FOREMAN'), true);
  assert.equal(ui.isVisitorGuest('GUEST_BONE_KING_GUARD'), false);
  assert.equal(ui.isVisitorGuest('NO_SUCH_ID'), false);

  resetUi();
});

// ============================================================
// 批 C1b（U13~U17）：前台动态（feedLines / stepTick / consumeEvents）
// ============================================================
const { VISIT } = await import('../config.js');
const { createGuest } = await import('../src/state.js');

function feedRows() {
  return elements.get('tray').children
    .filter((node) => node.dataset && node.dataset.feed !== undefined)
    .sort((a, b) => Number(a.dataset.feed) - Number(b.dataset.feed));
}

function trayTextNode() {
  return elements.get('tray').children.find((node) => !node.dataset || node.dataset.feed === undefined);
}

function withNaturalDisabled(fn) {
  const original = VISIT.NATURAL_ENABLED;
  VISIT.NATURAL_ENABLED = false;
  try {
    return fn();
  } finally {
    VISIT.NATURAL_ENABLED = original;
  }
}

// ============================================================
// U13 进入次日预告与清空昨日动态
// ============================================================
test('U13 进入次日预告与清空昨日动态：旧动态清除、invite 产生今日预告、只建一次计时器', () => {
  const state = resetUi();
  state.pendingVisitors = [{ npcId: 'ANT_FOREMAN', source: 'guaranteed', day: 1 }];
  state.nextArrivalAt = 1;
  ui.stepTick();
  assert.equal(feedRows()[0].textContent, '红魔蚁工头到店入座');

  state.invites = [{ npcId: 'ANT_FOREMAN', day: 1 }];
  click(ui.interactive.closeButton);
  assert.equal(state.closed, true);

  withNaturalDisabled(() => {
    const origChance = state.rng.chancePercent;
    state.rng.chancePercent = () => true;
    try {
      withIntervalSpy((calls) => {
        click(ui.interactive.nextDayButton);
        assert.equal(calls.length, 1);
        assert.equal(calls[0], 1000);
      });
    } finally {
      state.rng.chancePercent = origChance;
    }
  });

  const rows = feedRows();
  assert.equal(state.day, 2);
  assert.equal(rows.some((row) => row.textContent.includes('红魔蚁工头到店入座')), false);
  assert.equal(rows[0].textContent, '今日预告：红魔蚁工头将来访');
  assert.equal(rows[0].hidden, false);
  assert.equal(rows[1].hidden, true);
  assert.equal(rows[1].textContent, '');
});

// ============================================================
// U14 到店入座、入候位、候位补座
// ============================================================
test('U14 到店入座、入候位、候位补座：同批去重与普通客人无提示', () => {
  // (a) 空座位到店入座（同批 guestSeated + visitorSeated 只显示一条）
  {
    const state = resetUi();
    state.day = 2;
    state.pendingVisitors = [{ npcId: 'ANT_FOREMAN', source: 'guaranteed', day: 2 }];
    state.nextArrivalAt = 1;
    ui.stepTick();

    const rows = feedRows();
    assert.equal(rows[0].textContent, '红魔蚁工头到店入座');
    assert.equal(rows[0].hidden, false);
    assert.equal(rows[1].hidden, true);
    assert.equal(rows[1].textContent, '');
  }

  // (b) 座位全满、候位未满 → 入候位
  {
    const state = resetUi();
    state.day = 2;
    state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
    state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
    state.queue = [];
    state.pendingVisitors = [{ npcId: 'ANT_FOREMAN', source: 'guaranteed', day: 2 }];
    state.nextArrivalAt = 1;
    ui.stepTick();

    const rows = feedRows();
    assert.equal(rows[0].textContent, '红魔蚁工头到店，进入候位');
    assert.equal(rows[0].hidden, false);
    assert.equal(rows[1].hidden, true);
  }

  // (c) 队列里到访者补座
  {
    const state = resetUi();
    state.day = 2;
    state.nextArrivalAt = 999;
    state.queue = [{ guestId: 'ANT_FOREMAN', enqueuedAt: 0 }];
    ui.stepTick();

    const rows = feedRows();
    assert.equal(rows[0].textContent, '红魔蚁工头从候位入座');
    assert.equal(rows[0].hidden, false);
    assert.equal(rows[1].hidden, true);
  }

  // (d) 队列里普通客人补座不产生动态
  {
    const state = resetUi();
    state.day = 2;
    state.nextArrivalAt = 999;
    state.queue = [{ guestId: 'GUEST_BONE_KING_GUARD', enqueuedAt: 0 }];
    ui.stepTick();

    assert.equal(state.seats[0].guestId, 'GUEST_BONE_KING_GUARD');
    for (const row of feedRows()) {
      assert.equal(row.hidden, true);
      assert.equal(row.textContent, '');
    }
  }
});

// ============================================================
// U15 候位已满的推迟与去重
// ============================================================
test('U15 候位已满的推迟与去重：连续推迟只一条，入队移除 Set 后再推迟可再提示', () => {
  const state = resetUi();
  state.day = 2;
  state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
  state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
  state.queue = [
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 0 },
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 0 },
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 0 },
  ];
  state.pendingVisitors = [{ npcId: 'ANT_FOREMAN', source: 'guaranteed', day: 2 }];

  for (const at of [1, 2, 3]) {
    state.nextArrivalAt = at;
    ui.stepTick();
  }

  let rows = feedRows();
  assert.equal(rows[0].textContent, '红魔蚁工头到店，候位已满，暂在门口等候');
  assert.equal(rows[0].hidden, false);
  for (let i = 1; i < 5; i += 1) {
    assert.equal(rows[i].hidden, true);
    assert.equal(rows[i].textContent, '');
  }

  // 腾出一个候位，使之入候位并从 deferredNpcIds 移除
  state.queue.pop();
  state.nextArrivalAt = 4;
  ui.stepTick();

  rows = feedRows();
  assert.equal(rows[0].textContent, '红魔蚁工头到店，进入候位');
  assert.equal(rows[1].textContent, '红魔蚁工头到店，候位已满，暂在门口等候');
  assert.equal(rows[2].hidden, true);

  // 重新塞满候位并放回队首，推迟提示应再次出现
  state.queue = [
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 4 },
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 4 },
    { guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 4 },
  ];
  state.pendingVisitors = [{ npcId: 'ANT_FOREMAN', source: 'guaranteed', day: 2 }];
  state.nextArrivalAt = 5;
  ui.stepTick();

  rows = feedRows();
  assert.equal(rows[0].textContent, '红魔蚁工头到店，候位已满，暂在门口等候');
  assert.equal(rows[1].textContent, '红魔蚁工头到店，进入候位');
  assert.equal(rows[2].textContent, '红魔蚁工头到店，候位已满，暂在门口等候');
  assert.equal(rows[3].hidden, true);
});

// ============================================================
// U16 候位超时与计时器接线
// ============================================================
test('U16 候位超时与计时器接线：到访者超时、普通超时无提示、setInterval 回调走 stepTick', () => {
  // (a) 到访者候位超时
  {
    const state = resetUi();
    state.day = 2;
    state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
    state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
    state.queue = [{ guestId: 'ANT_FOREMAN', enqueuedAt: 0 }];
    state.time = 44;
    state.nextArrivalAt = 999;
    ui.stepTick();

    const rows = feedRows();
    assert.deepEqual(state.queue, []);
    assert.equal(rows[0].textContent, '红魔蚁工头等得太久，离开了');
    assert.equal(rows[0].hidden, false);
    assert.equal(rows[1].hidden, true);
    assert.equal(rows.some((row) => row.textContent.includes('queueTimeout')), false);
  }

  // (b) 普通客人候位超时不产生动态
  {
    const state = resetUi();
    state.day = 2;
    state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
    state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
    state.queue = [{ guestId: 'GUEST_APPRENTICE_SWORDSMAN', enqueuedAt: 0 }];
    state.time = 44;
    state.nextArrivalAt = 999;
    ui.stepTick();

    assert.deepEqual(state.queue, []);
    for (const row of feedRows()) {
      assert.equal(row.hidden, true);
      assert.equal(row.textContent, '');
    }
  }

  // (c) 计时器回调确实走 stepTick
  {
    const state = resetUi();
    click(ui.interactive.closeButton);

    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    let capturedCb = null;
    globalThis.setInterval = (cb) => {
      capturedCb = cb;
      return 1;
    };
    globalThis.clearInterval = () => {};
    try {
      withNaturalDisabled(() => {
        click(ui.interactive.nextDayButton);
      });
      assert.equal(typeof capturedCb, 'function');

      state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
      state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
      state.queue = [{ guestId: 'ANT_FOREMAN', enqueuedAt: 0 }];
      state.time = 44;
      state.nextArrivalAt = 999;

      capturedCb();

      const rows = feedRows();
      assert.equal(rows[0].textContent, '红魔蚁工头等得太久，离开了');
      assert.equal(rows[0].hidden, false);
      assert.equal(rows[1].hidden, true);
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
    }
  }
});

// ============================================================
// U17 容量、顺序、清空、守卫与只读
// ============================================================
test('U17 容量、顺序、清空、守卫与只读', () => {
  const state = resetUi();
  state.day = 2;
  state.seats[0] = createGuest(state, 'GUEST_BONE_KING_GUARD');
  state.seats[1] = createGuest(state, 'GUEST_WANDERING_SKELETON');
  state.queue = [];
  state.pendingVisitors = [
    { npcId: 'ANT_FOREMAN', source: 'natural', day: 2 },
    { npcId: 'APPRENTICE_PALADIN', source: 'natural', day: 2 },
    { npcId: 'ANT_R3', source: 'natural', day: 2 },
    { npcId: 'CLERGY_R4', source: 'natural', day: 2 },
    { npcId: 'ANT_R5', source: 'natural', day: 2 },
  ];

  // (a) 连续 6 次 stepTick 产生 6 条不同提示
  for (const at of [1, 2, 3, 4]) {
    state.nextArrivalAt = at;
    ui.stepTick();
  }
  state.seats[0] = null;
  state.nextArrivalAt = 5;
  ui.stepTick();
  state.seats[0] = null;
  state.nextArrivalAt = 999;
  ui.stepTick();

  const rowsAfterSix = feedRows();
  assert.equal(rowsAfterSix.length, 5);
  for (const row of rowsAfterSix) assert.equal(row.hidden, false);
  assert.deepEqual(
    rowsAfterSix.map((row) => row.textContent),
    [
      '红魔蚁工头从候位入座',
      '圣职4阶到店入座',
      '圣职4阶到店，候位已满，暂在门口等候',
      '蚁族3阶到店，进入候位',
      '见习圣骑士到店，进入候位',
    ],
  );
  assert.equal(
    rowsAfterSix.some((row) => row.textContent.includes('红魔蚁工头到店，进入候位')),
    false,
  );

  // (c) 守卫：tray 容器文本未被写脏、parentNode 正确、trayText 为托盘文字
  const trayEl = elements.get('tray');
  assert.equal(trayEl.textContent, '');
  for (const row of rowsAfterSix) {
    assert.equal(row.parentNode, trayEl);
  }
  assert.equal(trayTextNode().textContent, '托盘：空');

  // (d) 只读：已有动态下 render() 不抽随机数、不改 state、不改 feedRows
  const jsonBefore = JSON.stringify(state);
  const feedBefore = rowsAfterSix.map((row) => row.textContent);
  const origRng = state.rng;
  const origVisitRng = state.visitRng;
  const origRandom = Math.random;
  state.rng = throwingRng('state.rng');
  state.visitRng = throwingRng('state.visitRng');
  Math.random = () => {
    throw new Error('Math.random 不应在渲染路径被调用');
  };
  try {
    ui.render();
    ui.render();
  } finally {
    state.rng = origRng;
    state.visitRng = origVisitRng;
    Math.random = origRandom;
  }
  assert.equal(JSON.stringify(state), jsonBefore);
  assert.deepEqual(feedRows().map((row) => row.textContent), feedBefore);

  // (b) resetUi 清空；再填满 5 条后打烊进入次日也清空
  const fresh = resetUi();
  for (const row of feedRows()) {
    assert.equal(row.hidden, true);
    assert.equal(row.textContent, '');
  }

  fresh.day = 2;
  fresh.seats[0] = createGuest(fresh, 'GUEST_BONE_KING_GUARD');
  fresh.seats[1] = createGuest(fresh, 'GUEST_WANDERING_SKELETON');
  fresh.queue = [];
  fresh.pendingVisitors = [
    { npcId: 'ANT_FOREMAN', source: 'natural', day: 2 },
    { npcId: 'APPRENTICE_PALADIN', source: 'natural', day: 2 },
    { npcId: 'ANT_R3', source: 'natural', day: 2 },
    { npcId: 'CLERGY_R4', source: 'natural', day: 2 },
    { npcId: 'ANT_R5', source: 'natural', day: 2 },
  ];
  for (const at of [1, 2, 3, 4]) {
    fresh.nextArrivalAt = at;
    ui.stepTick();
  }
  fresh.seats[0] = null;
  fresh.nextArrivalAt = 5;
  ui.stepTick();
  for (const row of feedRows()) assert.equal(row.hidden, false);

  click(ui.interactive.closeButton);
  withNaturalDisabled(() => {
    click(ui.interactive.nextDayButton);
  });
  for (const row of feedRows()) {
    assert.equal(row.hidden, true);
    assert.equal(row.textContent, '');
  }

  resetUi();
});
