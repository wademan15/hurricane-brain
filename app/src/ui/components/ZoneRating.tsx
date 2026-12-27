/** Single 1 to 5 "in the zone" rating shown after Flow and Drift sessions. */

const QUESTION = 'How in the zone did you feel?';

export function ZoneRating({ value, onRate }: { value: number | null; onRate: (v: number | null) => void }) {
  return (
    <div role="group" aria-label={QUESTION} data-testid="zone-rating">
      <div style={{ marginBottom: 6 }}>{QUESTION}</div>
      <div className="ratebtns ratebtns-light">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            aria-label={`${QUESTION} ${n} of 5`}
            onClick={() => onRate(value === n ? null : n)}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="row split small dim">
        <span>1 not at all</span>
        <span>5 completely</span>
      </div>
    </div>
  );
}
