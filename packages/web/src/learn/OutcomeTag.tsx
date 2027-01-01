/** Outcome of a run as a small labelled tag (shape + word + colour). */
export function OutcomeTag({ outcome }: { outcome: string }) {
  const map: Record<string, [string, string]> = {
    deadlock: ['Deadlock', 'var(--danger)'],
    error: ['Error', 'var(--danger)'],
    stuck: ['Stuck', 'var(--warn)'],
    completed: ['Completed', 'var(--ok)'],
  };
  const [label, color] = map[outcome] ?? [outcome, 'var(--muted)'];
  return (
    <span className="chip" style={{ color }}>
      <span className="h-1.5 w-1.5 bg-current" />
      {label}
    </span>
  );
}
