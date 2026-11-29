(() => {
  const form = document.querySelector('#university-registration');
  const submit = form.querySelector('button[type="submit"]');
  const status = document.querySelector('#registration-status');
  const draft = document.querySelector('#registration-email-draft');

  function showStatus(message, error = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', error);
  }

  function offerDraft({ university, contactName, email, details }) {
    const subject = 'EvacSense university registration request';
    const lines = [`University: ${university}`, `Contact: ${contactName}`, `Email: ${email}`];
    if (details) lines.push('', details);
    draft.href = `mailto:evacsense@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n'))}`;
    draft.hidden = false;
  }

  form.addEventListener('input', () => {
    draft.hidden = true;
    showStatus('');
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const fields = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
    submit.disabled = true;
    form.querySelectorAll('input, textarea').forEach(field => { field.readOnly = true; });
    draft.hidden = true;
    showStatus('Sending your request…');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      const result = await response.json();
      if (response.ok && result.status === 'success') {
        form.reset();
        showStatus('Your request was sent. The EvacSense team will contact you by email.');
      } else if (response.status === 400 || response.status === 429) {
        showStatus(result.message, true);
      } else {
        showStatus('Online sending is unavailable. You can open an email draft with your details and send it to evacsense@gmail.com.', true);
        offerDraft(fields);
      }
    } catch {
      showStatus('We couldn’t confirm sending. You can try again or send your details to evacsense@gmail.com.', true);
      offerDraft(fields);
    } finally {
      submit.disabled = false;
      form.querySelectorAll('input, textarea').forEach(field => { field.readOnly = false; });
    }
  });

  form.hidden = false;
})();
