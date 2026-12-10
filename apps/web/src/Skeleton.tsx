export function Skeleton({ label, panels = false }: { label: string; panels?: boolean }) {
  return (
    <div className="stack placeholders" role="status" aria-label={label} aria-busy="true">
      {[1, 2].map((key) => (
        <div
          key={key}
          aria-hidden="true"
          className={panels ? "panel section placeholder" : "placeholder"}
        >
          <span />
          <span />
          {panels && <span />}
        </div>
      ))}
    </div>
  );
}
