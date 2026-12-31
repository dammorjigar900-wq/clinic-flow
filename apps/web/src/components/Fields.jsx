export function Field({ id, label, error, hint, children }) {
  return (
    <div className={`field ${error ? 'field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {error && <p id={`${id}-err`} className="field-error">{error}</p>}
    </div>
  );
}

const describedBy = (id, error, hint) => [error && `${id}-err`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;

export function TextField({ label, name, value, onChange, error, hint, type = 'text', ...rest }) {
  const id = `f-${name}`;
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <input id={id} name={name} type={type} value={value ?? ''} onChange={(e) => onChange(name, e.target.value)}
        aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, hint)} {...rest} />
    </Field>
  );
}

export function TextAreaField({ label, name, value, onChange, error, hint, ...rest }) {
  const id = `f-${name}`;
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <textarea id={id} name={name} rows={3} value={value ?? ''} onChange={(e) => onChange(name, e.target.value)}
        aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, hint)} {...rest} />
    </Field>
  );
}

export function SelectField({ label, name, value, onChange, error, hint, options, placeholder, ...rest }) {
  const id = `f-${name}`;
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <select id={id} name={name} value={value ?? ''} onChange={(e) => onChange(name, e.target.value)}
        aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, hint)} {...rest}>
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </Field>
  );
}

export function FormErrors({ errors, formError }) {
  const n = Object.keys(errors).filter((k) => k !== '_form').length;
  return (
    <>
      {n > 0 && <p role="alert" className="form-summary">Please fix {n === 1 ? 'the highlighted field' : `the ${n} highlighted fields`}.</p>}
      {formError && n === 0 && <p role="alert" className="form-summary">{formError}</p>}
    </>
  );
}
