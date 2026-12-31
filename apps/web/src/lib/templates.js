// Default board used by "New board": the clinic patient-flow template.
export const CLINIC_TEMPLATE = {
  columns: [
    { name: 'Registration', wipLimit: 20 }, { name: 'Triage', wipLimit: 12 }, { name: 'Consultation', wipLimit: 20 },
    { name: 'Diagnostics', wipLimit: 15 }, { name: 'Treatment', wipLimit: 12 }, { name: 'Billing & Discharge', wipLimit: 15 },
  ],
  lanes: [
    { name: 'Cardiology', color: '#c2410c' }, { name: 'Orthopaedics', color: '#1d4ed8' }, { name: 'Dermatology', color: '#7e22ce' },
    { name: 'Paediatrics', color: '#047857' }, { name: 'Gynaecology', color: '#be185d' },
  ],
};
