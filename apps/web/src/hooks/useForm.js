import { useRef, useState } from 'react';
import { validate } from '../lib/shared';
import { ApiError } from '../api/client';

/**
 * Form state where CLIENT and SERVER use identical rules: the same shared schema validates on submit
 * (and live after the first failed submit); a 422 from the API fills the same { field: message } map.
 */
export function useForm({ initial, schema, prepare = (v) => v, onSubmit }) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const touched = useRef(false);
  const formRef = useRef(null);

  const setField = (name, value) => {
    const next = { ...values, [name]: value };
    setValues(next);
    if (touched.current) setErrors(validate(schema, prepare(next)).errors);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    touched.current = true;
    setFormError('');
    const result = validate(schema, prepare(values));
    if (!result.success) {
      setErrors(result.errors);
      setTimeout(() => formRef.current?.querySelector('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await onSubmit(result.data, values);
    } catch (err) {
      if (err instanceof ApiError && err.fields) { setErrors(err.fields); setFormError(err.message); } else setFormError(err.message || 'Something went wrong');
    } finally {
      setSubmitting(false);
    }
  };

  return { values, errors, formError, submitting, setField, setErrors, formRef, formProps: { onSubmit: handleSubmit, noValidate: true, ref: formRef } };
}
