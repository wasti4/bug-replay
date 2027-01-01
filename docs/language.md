# The `.thr` mini-language

A small C-like language for concurrency exercises: shared variables, threads,
counting semaphores and locks. Programs are deliberately tiny so that **every**
interleaving can be explored.

```c
// globals (shared between all threads)
int counter = 0;
int balance[2] = {100, 100};
bool ready = false;
const int N = 3;              // compile-time constant
semaphore mutex = 1;          // counting semaphore
semaphore fork[N] = 1;        // array: every element starts at 1
semaphore slots[2] = {1, 0};  // array with explicit values
lock accA;                    // mutex with an owner
lock accounts[2];

thread Philosopher[N] {       // N copies; `tid` = 0..N-1 inside
  int left = tid;             // thread-local variable
  int right = (tid + 1) % N;
  wait(fork[left]);           // aliases: P(), down()
  wait(fork[right]);
  print("eating", tid);
  signal(fork[right]);        // aliases: V(), up()
  signal(fork[left]);
}

thread Worker {
  repeat (2) {                // bounded loop
    lock(accA);
    counter = counter + 1;
    unlock(accA);
  }
}

final {                       // runs once after ALL threads finished
  assert(counter == 2);
}
```

## Declarations

| Form                                                                | Meaning                                                          |
| ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `int x;` `int x = e;` `bool b = true;`                              | shared scalar (default 0 / false)                                |
| `int a[3];` `int a[3] = 7;` `int a[2] = {1, 2};`                    | shared one-dimensional array                                     |
| `const int N = 3;`                                                  | constant, usable in sizes, thread counts and expressions         |
| `semaphore s = 1;` `semaphore s[3] = 1;` `semaphore s[2] = {1, 0};` | counting semaphore(s), start value ≥ 0                           |
| `lock l;` `lock l[2];`                                              | non-reentrant mutex with an owner                                |
| `thread T { … }` / `thread T[n] { … }`                              | one thread / `n` copies with `tid = 0..n-1` (at most 16 threads) |
| `final { … }`                                                       | checked once when every thread has finished (no `tid` here)      |

Array sizes are 1..64. Initial values must be constant expressions.

## Statements

| Statement                                              | Notes                                                                                                                            |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `int x = e;` `int a[4];`                               | thread-local variable (inside a thread or `final`)                                                                               |
| `x = e;` `x += e;` `x -= e;` `x++;` `x--;` `a[i] = e;` | assignment                                                                                                                       |
| `if (c) S else S`                                      | `else` optional                                                                                                                  |
| `while (c) S`                                          | bounded by **MAX_LOOP** iterations (default 20); exceeding it is reported as a runtime error ("possible livelock or starvation") |
| `repeat (n) S`                                         | runs `S` exactly `n` times                                                                                                       |
| `wait(s)` / `P(s)` / `down(s)`                         | enabled only when `s > 0`, then `s = s - 1`; otherwise the thread is **blocked**                                                 |
| `signal(s)` / `V(s)` / `up(s)`                         | `s = s + 1`                                                                                                                      |
| `lock(l)`                                              | enabled only when `l` is free; the thread becomes the owner. Locking a lock you already own blocks forever                       |
| `unlock(l)`                                            | only the owner may unlock; anything else is a **runtime error**                                                                  |
| `atomic { … }`                                         | executes as one indivisible step. If any `wait`/`lock` inside would block, the whole block waits                                 |
| `assert(c);`                                           | failing is a bug ("assertion failure")                                                                                           |
| `print("text", e, …);`                                 | goes to the Output tab                                                                                                           |
| `skip;` `;`                                            | no-op                                                                                                                            |

## Expressions

Integers and booleans, `+ - * / %` (C semantics: integer division truncates,
division by zero is a runtime error), `== != < <= > >=`, `&& || !`
(short-circuit), parentheses, indexing `a[i]` (out of bounds is a runtime
error) and `tid`. Booleans are 0/1 internally; integer conditions follow C
(non-zero is true).

## Atomicity — what is one step?

This is what makes races visible:

- **Every access to a shared (global) variable is its own atomic step.**
  `counter = counter + 1` compiles to two steps:
  `t = load counter` → `store counter = t + 1`. Another thread can run in between.
- `wait`, `signal`, `lock`, `unlock` are one step each.
- Operations on thread-local variables, `if`/`while` tests on locals, `print`
  and `assert` on locals are merged into the neighbouring step (they cannot
  change what other threads see), so they do not blow up the state space.
- `atomic { … }` is exactly one step.
- Every step remembers its source line and column — that is what the editor
  highlights during replay.

## What counts as a bug

| Bug                   | Definition                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Deadlock**          | no thread can run, but not all threads have finished                                                                                                           |
| **Assertion failure** | an `assert` (in a thread or in `final`) is false                                                                                                               |
| **Runtime error**     | `unlock` by a non-owner, array index out of bounds, division by zero, `while` exceeding MAX_LOOP                                                               |
| **Data race**         | two accesses to the same shared location from different threads, at least one a write, not ordered by happens-before (signal→wait, unlock→lock, atomic blocks) |

## Compile errors

Errors are reported with line and column and shown as markers in the editor,
e.g. `line 3: 'y' is not declared`, `wait() expects a semaphore, but 'x' is not
a semaphore`, `'tid' is not available in the final block`,
`Syntax error: expected ";" before '}'`.

The grammar lives in [`packages/engine/src/parser/thr.ohm`](../packages/engine/src/parser/thr.ohm).
