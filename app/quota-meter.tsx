/** One block per lead in the monthly quota, filled as leads arrive. */
export function QuotaMeter({ used, quota }: { used: number; quota: number }) {
  return (
    <span className={used >= quota ? "meter full" : "meter"} role="img" aria-label={`${used} of ${quota} used this month`}>
      {Array.from({ length: quota }, (_, i) => <i key={i} className={i < used ? "on" : undefined} />)}
    </span>
  );
}
