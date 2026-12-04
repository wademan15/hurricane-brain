/** Name and the safety questions for a new person. Pure layout; the caller saves. */
import type { SafetyFlag } from '../../training';
import type { AgeGroup } from '../../storage';
import { SAFETY_QUESTIONS } from '../copy';
import { Field } from './kit';

export interface NewPerson {
  name: string;
  ageGroup: AgeGroup | null;
  safety: Partial<Record<SafetyFlag, boolean>>;
}

export function ProfileForm({ value, onChange, withSafety = true, withIdentity = true }: { value: NewPerson; onChange: (v: NewPerson) => void; withSafety?: boolean; withIdentity?: boolean }) {
  return (
    <div className="stack">
      {withIdentity ? (
        <Field label="Name" hint="Only used on this device, to tell people apart. Leave it empty to be called Me; you can rename a person later.">
          <input type="text" value={value.name} maxLength={40} autoComplete="off" placeholder="Me" onChange={(e) => onChange({ ...value, name: e.target.value })} />
        </Field>
      ) : null}
      {withSafety ? (
        <fieldset className="plain">
          <legend className="label">Does any of this apply?</legend>
          <p className="small dim">The answers stay on this device. They only decide which programs and techniques are offered.</p>
          {SAFETY_QUESTIONS.map((q) => (
            <label key={q.flag} className="check">
              <input type="checkbox" checked={!!value.safety[q.flag]} onChange={(e) => onChange({ ...value, safety: { ...value.safety, [q.flag]: e.target.checked } })} />
              <span>{q.text}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}
