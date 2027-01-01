// Deterministic, template-based explanation built only from BugReport facts.
// Used when no LLM key is configured or the LLM call fails.
import type { BugReport, StoryStep } from './report.ts';

export type Lang = 'en' | 'ru' | 'zh';

export interface Explanation {
  summary: string;
  story: { step: number; text: string }[];
  root_cause: string;
  fix: { explanation: string; patched_code: string };
}

interface Phrases {
  cyclePart: (
    t: string,
    held: string | null,
    wants: string,
    owner: string,
    maySignal: boolean,
  ) => string;
  circular: string;
  waitsForever: (t: string, obj: string) => string;
  ponr: (step: number, text: string) => string;
  ponrStart: string;
  deadlockSummary: (n: number) => string;
  allBlocked: (list: string) => string;
  raceSummary: (loc: string, a: string, b: string) => string;
  assertSummary: (msg: string) => string;
  runtimeSummary: (msg: string) => string;
  raceCause: (loc: string, a: string, la: number, b: string, lb: number) => string;
  noSync: string;
  read: string;
  write: string;
  advice: Record<
    'lockOrder' | 'semOrder' | 'missingSignal' | 'mutex' | 'unlock' | 'bounds' | 'loop' | 'generic',
    string
  >;
  referenceFix: string;
  noFix: string;
}

const EN: Phrases = {
  cyclePart: (t, held, wants, owner, may) =>
    `${t}${held ? ` holds ${held} and` : ''} waits for ${wants}, ${may ? `which only ${owner} could signal` : `held by ${owner}`}`,
  circular: 'a circular wait: nobody can ever continue.',
  waitsForever: (t, obj) => `${t} waits for ${obj}, but no running thread will ever signal it`,
  ponr: (step, text) =>
    `The point of no return was step ${step} (${text}): after it the bug happens under every possible schedule.`,
  ponrStart: 'The bug is already inevitable in the initial state.',
  deadlockSummary: (n) =>
    `The program deadlocks: ${n} thread${n === 1 ? ' is' : 's are'} blocked forever.`,
  allBlocked: (list) => `Now every unfinished thread is blocked: ${list}.`,
  raceSummary: (loc, a, b) =>
    `${a} and ${b} access ${loc} at the same time without synchronisation (a data race).`,
  assertSummary: (msg) => `The check assert(${msg}) fails.`,
  runtimeSummary: (msg) => `The program crashes with a runtime error: ${msg}.`,
  raceCause: (loc, a, la, b, lb) =>
    `Data race on ${loc}: ${a} (line ${la}) and ${b} (line ${lb}) are not ordered by any lock or semaphore, so one thread's update can be lost or seen half-way.`,
  noSync: 'The accesses are not protected by any lock or semaphore.',
  read: 'reads',
  write: 'writes',
  advice: {
    lockOrder:
      'Make every thread acquire the resources in one global order (for example: always the lower index first), or take both inside a single atomic { } block.',
    semOrder:
      'Wait on the counting semaphore (e.g. empty/full) BEFORE taking the mutex, so that a thread never sleeps while holding the mutex.',
    missingSignal:
      'Make sure every wait() has a matching signal() on every path, so a waiting thread is always woken up.',
    mutex:
      'Protect the shared variable with a lock (or a semaphore initialised to 1) so that the whole read-check-write sequence runs as one critical section.',
    unlock:
      'Only the thread that locked a lock may unlock it; pair every lock() with an unlock() in the same thread.',
    bounds: 'Check the array index before using it.',
    loop: 'The loop never finishes under some schedule (livelock/starvation). Use a semaphore to wait instead of spinning, or raise MAX_LOOP.',
    generic: 'Add synchronisation so that the bad interleaving becomes impossible.',
  },
  referenceFix: 'Reference fix from the examples gallery.',
  noFix: 'No automatic patch in template mode — apply the advice above.',
};

const RU: Phrases = {
  cyclePart: (t, held, wants, owner, may) =>
    `${t}${held ? ` держит ${held} и` : ''} ждёт ${wants}, ${may ? `который может освободить только ${owner}` : `который держит ${owner}`}`,
  circular: 'циклическое ожидание: никто не может продолжить.',
  waitsForever: (t, obj) => `${t} ждёт ${obj}, но ни один работающий поток уже не сделает signal`,
  ponr: (step, text) =>
    `Точка невозврата — шаг ${step} (${text}): после него баг происходит при любом планировании.`,
  ponrStart: 'Баг неизбежен уже в начальном состоянии.',
  deadlockSummary: (n) => `Программа зависает (дедлок): заблокировано навсегда потоков — ${n}.`,
  allBlocked: (list) => `Теперь все незавершённые потоки заблокированы: ${list}.`,
  raceSummary: (loc, a, b) =>
    `${a} и ${b} одновременно обращаются к ${loc} без синхронизации (гонка данных).`,
  assertSummary: (msg) => `Проверка assert(${msg}) не проходит.`,
  runtimeSummary: (msg) => `Программа падает с ошибкой выполнения: ${msg}.`,
  raceCause: (loc, a, la, b, lb) =>
    `Гонка на ${loc}: ${a} (строка ${la}) и ${b} (строка ${lb}) не упорядочены ни одним lock'ом или семафором, поэтому обновление одного потока может потеряться.`,
  noSync: "Обращения не защищены ни lock'ом, ни семафором.",
  read: 'читает',
  write: 'пишет',
  advice: {
    lockOrder:
      'Пусть все потоки захватывают ресурсы в одном глобальном порядке (например, сначала меньший индекс) или берут оба внутри одного блока atomic { }.',
    semOrder:
      'Сначала ждите счётный семафор (empty/full), и только ПОТОМ берите mutex, чтобы поток никогда не засыпал, удерживая mutex.',
    missingSignal: 'Убедитесь, что у каждого wait() есть парный signal() на любом пути выполнения.',
    mutex:
      "Защитите общую переменную lock'ом (или семафором со значением 1), чтобы чтение, проверка и запись шли одной критической секцией.",
    unlock:
      'Освобождать lock может только поток, который его захватил; делайте lock() и unlock() в одном потоке.',
    bounds: 'Проверяйте индекс массива перед обращением.',
    loop: 'Цикл не завершается при некотором планировании (livelock/голодание). Ждите на семафоре вместо активного ожидания или увеличьте MAX_LOOP.',
    generic: 'Добавьте синхронизацию, чтобы плохой порядок выполнения стал невозможен.',
  },
  referenceFix: 'Эталонное исправление из галереи примеров.',
  noFix: 'В шаблонном режиме автоматического патча нет — примените совет выше.',
};

const ZH: Phrases = {
  cyclePart: (t, held, wants, owner, may) =>
    `${t}${held ? ` 持有 ${held}，并` : ' '}等待 ${wants}（${may ? `只有 ${owner} 能释放它` : `被 ${owner} 持有`}）`,
  circular: '形成循环等待：没有任何线程能继续执行。',
  waitsForever: (t, obj) => `${t} 等待 ${obj}，但没有任何运行中的线程会再 signal 它`,
  ponr: (step, text) => `不可挽回点是第 ${step} 步（${text}）：此后无论如何调度，错误都必然发生。`,
  ponrStart: '错误在初始状态就已不可避免。',
  deadlockSummary: (n) => `程序发生死锁：${n} 个线程被永久阻塞。`,
  allBlocked: (list) => `现在所有未完成的线程都被阻塞：${list}。`,
  raceSummary: (loc, a, b) => `${a} 和 ${b} 在没有同步的情况下同时访问 ${loc}（数据竞争）。`,
  assertSummary: (msg) => `断言 assert(${msg}) 失败。`,
  runtimeSummary: (msg) => `程序出现运行时错误：${msg}。`,
  raceCause: (loc, a, la, b, lb) =>
    `${loc} 上的数据竞争：${a}（第 ${la} 行）和 ${b}（第 ${lb} 行）之间没有任何锁或信号量排序，因此一个线程的更新可能丢失。`,
  noSync: '这些访问没有受到任何锁或信号量的保护。',
  read: '读取',
  write: '写入',
  advice: {
    lockOrder:
      '让所有线程按同一个全局顺序获取资源（例如总是先取较小的编号），或在一个 atomic { } 块中同时获取。',
    semOrder: '先等待计数信号量（empty/full），再获取 mutex，这样线程不会在持有 mutex 时睡眠。',
    missingSignal: '确保每个 wait() 在每条路径上都有对应的 signal()。',
    mutex: '用锁（或初值为 1 的信号量）保护共享变量，使读取、检查和写入成为一个临界区。',
    unlock: '只有加锁的线程才能解锁；在同一线程中配对使用 lock() 和 unlock()。',
    bounds: '使用数组下标前先检查范围。',
    loop: '在某些调度下循环永不结束（活锁/饥饿）。请用信号量等待代替忙等，或增大 MAX_LOOP。',
    generic: '添加同步，使错误的交错执行不可能发生。',
  },
  referenceFix: '来自示例库的参考修复。',
  noFix: '模板模式下没有自动补丁——请按上述建议修改。',
};

export const PHRASES: Record<Lang, Phrases> = { en: EN, ru: RU, zh: ZH };

function cycleText(r: BugReport, P: Phrases): { text: string; hasMaySignal: boolean } | null {
  const wf = r.waitFor;
  if (!wf || wf.cycle.length === 0) return null;
  const label = (id: string) => wf.nodes.find((n) => n.id === id)?.label ?? id;
  const c = wf.cycle;
  const parts: string[] = [];
  let hasMaySignal = false;
  for (let i = 0; i < c.length; i++) {
    if (!c[i].startsWith('t')) continue;
    const wants = c[(i + 1) % c.length];
    const next = c[(i + 2) % c.length];
    const held = c[(i - 1 + c.length) % c.length];
    const edge = wf.edges.find((e) => e.from === wants && e.to === next);
    const holds = wf.edges.find((e) => e.from === held && e.to === c[i])?.kind === 'holds';
    const may = edge?.kind === 'may-signal';
    if (may) hasMaySignal = true;
    parts.push(
      P.cyclePart(label(c[i]), holds ? label(held) : null, label(wants), label(next), may),
    );
  }
  return { text: parts.join('; ') + ' — ' + P.circular, hasMaySignal };
}

function pickStory(r: BugReport): StoryStep[] {
  const important = new Set<number>();
  if (r.kind === 'deadlock') {
    const objs = new Set(
      r.waitFor?.nodes.filter((n) => n.kind === 'resource').map((n) => n.label) ?? [],
    );
    for (const b of r.blocked) objs.add(b.obj);
    for (const s of r.steps)
      if ((s.kind === 'wait' || s.kind === 'lock') && [...objs].some((o) => s.text.includes(o)))
        important.add(s.step);
  } else {
    const locs = new Set(r.races.map((race) => race.loc));
    for (const s of r.steps) {
      if (
        s.kind === 'write' ||
        ((s.kind === 'read' || s.kind === 'atomic') &&
          [...locs].some((l) => s.text.includes(l + ' ')))
      )
        important.add(s.step);
    }
    if (r.totalSteps) important.add(r.totalSteps);
  }
  if (r.pointOfNoReturn && r.pointOfNoReturn.step > 0) important.add(r.pointOfNoReturn.step);
  const picked = r.steps.filter((s) => important.has(s.step));
  return (picked.length ? picked : r.steps.slice(-4)).slice(-8);
}

export function templateExplanation(
  r: BugReport,
  lang: Lang = 'en',
  referenceFix?: string,
): Explanation {
  const P = PHRASES[lang];
  const story = pickStory(r).map((s) => ({ step: s.step, text: s.text }));
  let summary: string;
  let root: string;
  let advice: string;
  const ponrStep = r.pointOfNoReturn ? r.steps[r.pointOfNoReturn.step - 1] : undefined;
  const ponrText = r.pointOfNoReturn
    ? r.pointOfNoReturn.step === 0
      ? P.ponrStart
      : P.ponr(r.pointOfNoReturn.step, ponrStep?.text ?? '')
    : '';

  switch (r.kind) {
    case 'deadlock': {
      const cyc = cycleText(r, P);
      summary = P.deadlockSummary(r.blocked.length);
      root = cyc
        ? cyc.text
        : r.blocked.map((b) => P.waitsForever(b.threadLabel, b.obj)).join('; ') + '.';
      const usesLocks = r.waitFor?.nodes.some(
        (n) => n.kind === 'resource' && n.id.startsWith('lock:'),
      );
      advice = !cyc
        ? P.advice.missingSignal
        : cyc.hasMaySignal && !usesLocks
          ? P.advice.semOrder
          : P.advice.lockOrder;
      if (r.blocked.length)
        story.push({
          step: r.totalSteps,
          text: P.allBlocked(r.blocked.map((b) => `${b.threadLabel} → ${b.obj}`).join(', ')),
        });
      break;
    }
    case 'race': {
      const race = r.races[0];
      summary = race
        ? P.raceSummary(race.loc, race.first.threadLabel, race.second.threadLabel)
        : r.message;
      root = race
        ? P.raceCause(
            race.loc,
            race.first.threadLabel,
            race.first.line,
            race.second.threadLabel,
            race.second.line,
          )
        : P.noSync;
      advice = P.advice.mutex;
      break;
    }
    case 'assert': {
      summary = P.assertSummary((r.error?.message ?? r.message).replace(/^assertion failed: /, ''));
      const race = r.races[0];
      root = race
        ? P.raceCause(
            race.loc,
            race.first.threadLabel,
            race.first.line,
            race.second.threadLabel,
            race.second.line,
          )
        : P.advice.generic;
      advice = race ? P.advice.mutex : P.advice.generic;
      break;
    }
    default: {
      summary = P.runtimeSummary(r.error?.message ?? r.message);
      root = r.error?.message ?? r.message;
      const m = r.error?.message ?? '';
      advice = m.includes('unlock')
        ? P.advice.unlock
        : m.includes('out of bounds')
          ? P.advice.bounds
          : r.error?.kind === 'bound'
            ? P.advice.loop
            : P.advice.generic;
    }
  }
  if (ponrText) root += ' ' + ponrText;
  return {
    summary,
    story,
    root_cause: root,
    fix: {
      explanation: advice + ' ' + (referenceFix ? P.referenceFix : P.noFix),
      patched_code: referenceFix ?? '',
    },
  };
}
