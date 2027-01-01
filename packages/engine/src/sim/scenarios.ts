// Predefined scenarios for the simple ("Learn") mode. They use locks, which
// have a real owner: lock() = ACQUIRE, unlock() = RELEASE, print() = PRINT.

export interface Scenario {
  id: string;
  title: string;
  /** one sentence shown under the selector */
  summary: string;
  source: string;
  /** the alternative run by "What if?", if any */
  whatIf: { scenarioId: string; label: string; description: string } | null;
}

const PHILOSOPHERS_DEADLOCK = `// Dining philosophers: 3 philosophers, 3 forks (locks).
// Every philosopher takes the LEFT fork, then the RIGHT fork.
lock fork[3];

thread Philosopher[3] {
  int left = tid;
  int right = (tid + 1) % 3;
  lock(fork[left]);
  lock(fork[right]);
  print("eating", tid);
  unlock(fork[right]);
  unlock(fork[left]);
}
`;

const PHILOSOPHERS_ORDERED = `// Dining philosophers: 3 philosophers, 3 forks (locks).
// Every philosopher takes the LOWER-numbered fork first (one global order).
lock fork[3];

thread Philosopher[3] {
  int left = tid;
  int right = (tid + 1) % 3;
  int first = left;
  int second = right;
  if (right < left) {
    first = right;
    second = left;
  }
  lock(fork[first]);
  lock(fork[second]);
  print("eating", tid);
  unlock(fork[second]);
  unlock(fork[first]);
}
`;

const CIRCULAR_WAIT = `// Circular resource wait: two bank transfers lock the two accounts
// in opposite orders.
int a = 100;
int b = 100;
lock accountA;
lock accountB;

thread TransferAB {
  lock(accountA);
  lock(accountB);
  a = a - 30;
  b = b + 30;
  unlock(accountB);
  unlock(accountA);
}

thread TransferBA {
  lock(accountB);
  lock(accountA);
  b = b - 50;
  a = a + 50;
  unlock(accountA);
  unlock(accountB);
}
`;

const CIRCULAR_WAIT_ORDERED = `// Circular resource wait, fixed: both transfers lock accountA first,
// then accountB (one global order).
int a = 100;
int b = 100;
lock accountA;
lock accountB;

thread TransferAB {
  lock(accountA);
  lock(accountB);
  a = a - 30;
  b = b + 30;
  unlock(accountB);
  unlock(accountA);
}

thread TransferBA {
  lock(accountA);
  lock(accountB);
  b = b - 50;
  a = a + 50;
  unlock(accountB);
  unlock(accountA);
}
`;

export const SCENARIOS: Scenario[] = [
  {
    id: 'philosophers-deadlock',
    title: 'Dining Philosophers — Deadlock',
    summary: 'Each philosopher picks up the left fork, then the right one.',
    source: PHILOSOPHERS_DEADLOCK,
    whatIf: {
      scenarioId: 'philosophers-ordered',
      label: 'Take the lower-numbered fork first',
      description:
        'Every philosopher acquires the forks in one global order (lower index first), so a circular wait cannot form.',
    },
  },
  {
    id: 'philosophers-ordered',
    title: 'Dining Philosophers — No Deadlock',
    summary: 'Each philosopher picks up the lower-numbered fork first.',
    source: PHILOSOPHERS_ORDERED,
    whatIf: null,
  },
  {
    id: 'circular-wait',
    title: 'Circular Resource Wait',
    summary: 'Two transfers lock two accounts in opposite orders.',
    source: CIRCULAR_WAIT,
    whatIf: {
      scenarioId: 'circular-wait-ordered',
      label: 'Lock accountA before accountB in both transfers',
      description:
        'Both transfers acquire the accounts in the same order, so neither can hold one account while waiting for the other.',
    },
  },
];

/** Alternatives that are only reachable through "What if?". */
export const WHAT_IF_SCENARIOS: Scenario[] = [
  {
    id: 'circular-wait-ordered',
    title: 'Circular Resource Wait — Ordered',
    summary: 'Both transfers lock accountA first, then accountB.',
    source: CIRCULAR_WAIT_ORDERED,
    whatIf: null,
  },
];

export function scenarioById(id: string): Scenario | undefined {
  return [...SCENARIOS, ...WHAT_IF_SCENARIOS].find((s) => s.id === id);
}
