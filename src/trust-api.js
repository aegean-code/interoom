export function trustError(error) {
  if (error?.code === '42501') return 'You don’t have permission for this action. Check that you’re signed in with the right account.';
  if (error?.code === '40001') return 'This item changed. Refresh to see its latest status before trying again.';
  if (error?.code === '22023') return 'Check the fields and current status, then try again. Your school must be saved in your profile first.';
  if (error?.code === 'P0001') return 'You’ve reached the request limit. Please try again later.';
  return 'Couldn’t save or load this information. Check your connection and try again.';
}

export function createTrustApi(client) {
  async function rpc(name, args) {
    if (!client) throw new Error('Connection unavailable');
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }
  return {
    status: () => rpc('student_verification_status'),
    request: (website, explanation) => rpc('student_request_verification', { school_website: website.trim(), explanation: explanation.trim() }),
    requestSchoolEmail: explanation => rpc('student_request_school_email_verification', { explanation: explanation.trim() }),
    cancel: item => rpc('student_cancel_verification', { request_id: item.id, expected_version: item.version }),
    queue: (kind, status, page) => rpc('trust_admin_queue', { queue_kind: kind, status_filter: status, page_number: page }),
    review: (kind, item, decision, note, criteriaConfirmed) => {
      if (kind === 'verification' && decision === 'approve' && item.school_email_domain) {
        return rpc('student_review_school_email_verification', {
          request_id: item.id, expected_version: item.version, review_note: note.trim(),
          criteria_confirmed: criteriaConfirmed, expected_domain_version: item.school_email_domain_version,
        });
      }
      return rpc(kind === 'verification' ? 'student_review_verification' : 'trust_review_report', {
        [kind === 'verification' ? 'request_id' : 'case_id']: item.id, expected_version: item.version, decision, review_note: note.trim(),
      });
    },
    domains: page => rpc('trust_school_email_domains', { page_number: page }),
    saveDomain: domain => rpc('trust_save_school_email_domain', {
      domain_name: domain.domain.trim(), school_name: domain.school.trim(),
      eligibility_criteria: domain.eligibility_criteria.trim(), is_active: domain.active, expected_version: domain.version,
    }),
  };
}

export function schoolWebsite(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
