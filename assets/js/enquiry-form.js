'use strict';
// ---- Multi-step enquiry form in the popup ----
// Steps: service -> details -> timing -> contact. The answers are written into the message,
// so contact.php receives the same fields as before: name, email, service, message.
// Service names must match SERVICES in contact.php.
(() => {
  const SITE = { key: 'Website', label: 'Your website address', type: 'text', hint: 'example.com' };
  const SERVICES = [
    { name: 'Free Website Audit', note: 'See what to fix first', steps: ['service', 'details', 'contact'],
      title: 'Get a free website audit.', copy: 'Tell me where to look. I’ll reply by email with what I’d fix first.', send: 'Request My Free Audit',
      ask: [{ ...SITE, required: true },
        { key: 'Main goal', label: 'What matters most to you?', options: ['More enquiries', 'A better design', 'A faster website', 'Showing up on Google'] }] },
    { name: 'Web Development', note: 'WordPress website or MERN web app',
      ask: [{ key: 'Project type', label: 'What would you like built?', options: ['WordPress website', 'Online store', 'MERN web app', 'Not sure yet'] },
        { key: 'Starting point', label: 'Where are you starting from?', options: ['A brand new website', 'Redesigning my website', 'Fixing or adding to my website'] },
        { ...SITE, label: 'Current website, if you have one' }] },
    { name: 'Software Development', note: 'Dashboards, portals and tools',
      ask: [{ key: 'Project type', label: 'What should it help with?', options: ['Managing daily work', 'A customer portal', 'Dashboards and reports', 'Connecting systems', 'Something else'] },
        { key: 'Starting point', label: 'Where are you starting from?', options: ['Just an idea', 'Replacing spreadsheets', 'Improving existing software'] }] },
    { name: 'Mobile App Development', note: 'iPhone and Android apps',
      ask: [{ key: 'Platforms', label: 'Where should it run?', options: ['iPhone and Android', 'iPhone only', 'Android only', 'Not sure yet'] },
        { key: 'Starting point', label: 'Where are you starting from?', options: ['Just an idea', 'I have designs', 'I already have an app'] },
        { ...SITE, label: 'Your website, if you have one' }] },
    { name: 'Lead Generation / CRM', note: 'Capture leads and follow up',
      ask: [{ key: 'Leads come from', label: 'Where do most of your leads come from now?', options: ['My website', 'Social media', 'Paid ads', 'Referrals', 'Not many yet'] },
        { key: 'CRM', label: 'Do you use a CRM?', options: ['GoHighLevel', 'Another CRM', 'Not yet'] },
        { ...SITE, label: 'Your website, if you have one' }] },
    { name: 'Zapier or n8n Automation', note: 'Connect tools, cut manual work',
      ask: [{ key: 'Automate', label: 'What would you like to automate?', options: ['Lead follow-ups', 'Copying data between tools', 'Bookings and reminders', 'Something else'] },
        { key: 'Tools used', label: 'Which tools do you use now?', type: 'text', hint: 'Gmail, Google Sheets, HubSpot' }] },
    { name: 'Care & Improvements', note: 'Updates, fixes and support', noBudget: true,
      ask: [{ key: 'Needs', label: 'What do you need most?', options: ['Regular updates and backups', 'Fixing a problem', 'Small changes'] },
        { ...SITE }] },
    { name: 'Something Else', note: 'Tell me in your own words', steps: ['service', 'timing', 'contact'], needsMessage: true, ask: [] }
  ];
  const TIMING = [
    { key: 'Start', label: 'When would you like to start?', options: ['As soon as possible', 'Within a month', 'In 1 to 3 months', 'Just exploring'] },
    { key: 'Budget', label: 'What’s your rough budget (USD)?', options: ['Under $600', '$600 to $1,250', '$1,250 to $2,500', '$2,500 to $5,000', 'Over $5,000', 'Not sure yet'] }
  ];
  const STEP_TEXT = {
    service: ['What can I help with?', 'Pick the closest match. You can add details next.'],
    details: ['A little more detail.', 'Quick answers are fine. Skip anything you’re not sure about.'],
    timing: ['Timing and budget.', 'A rough idea helps me suggest the right option.'],
    contact: ['Where should I reply?', 'I’ll read your answers and get back to you by email.']
  };
  const ENDPOINT = '/contact.php';
  const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
  const SITE_RE = /^(https?:\/\/)?[^\s<>@\/.]+(\.[^\s<>@\/.]+)+(\/[^\s<>]*)?$/i;
  const TAG_RE = /<\s*\/?\s*[a-z!][^>]*>/i;
  const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

  const $ = id => document.getElementById(id);
  const dialog = $('project-dialog'), form = $('project-form'), status = $('form-status');
  const title = $('dialog-title'), copy = dialog.querySelector('.dialog-copy'), eyebrow = dialog.querySelector('.dialog-eyebrow');
  const bar = dialog.querySelector('.form-progress'), back = form.querySelector('.form-back');
  const submit = form.querySelector('.form-submit'), submitText = submit.querySelector('.form-submit-text');
  const messageLabel = form.querySelector('label[for="project-message"]');
  const panels = Object.fromEntries([...form.querySelectorAll('[data-step]')].map(p => [p.dataset.step, p]));
  const clean = v => String(v || '').replace(/\s+/g, ' ').trim();

  let service = null, answers = {}, step = 'service', plan = '', openedFor = null, openedAt = 0, trigger = null, busy = false;
  const steps = () => service?.steps || ['service', 'details', 'timing', 'contact'];

  // ---- Building blocks ----
  const make = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text) el.textContent = text; return el; };
  let uid = 0;
  function choices(label, name, options, selected, onPick, hideLabel) {
    const set = make('fieldset', 'form-choices');
    set.append(make('legend', hideLabel ? 'sr-only' : '', label));
    const list = make('div', 'choice-list');
    options.forEach(o => {
      const opt = typeof o === 'string' ? { name: o } : o;
      const wrap = make('label', opt.note ? 'choice choice--card' : 'choice'), radio = make('input'), face = make('span', 'choice-face');
      radio.type = 'radio'; radio.name = name; radio.value = opt.name; radio.checked = opt.name === selected;
      face.append(make('b', '', opt.name)); if (opt.note) face.append(make('small', '', opt.note));
      radio.addEventListener('change', () => onPick(opt.name));
      wrap.append(radio, face); list.append(wrap);
    });
    set.append(list); return set;
  }
  function textField(q) {
    const wrap = make('div', 'form-field'), label = make('label', '', q.label), input = make('input');
    input.id = label.htmlFor = `q-${++uid}`;
    input.type = 'text'; input.maxLength = 200; input.placeholder = q.hint || ''; input.value = answers[q.key] || '';
    if (q.key === 'Website') { input.inputMode = 'url'; input.autocomplete = 'url'; input.autocapitalize = 'none'; input.spellcheck = false; }
    input.addEventListener('input', () => { answers[q.key] = input.value; setError(input, ''); });
    q.el = input;
    wrap.append(label, input); return wrap;
  }
  const question = q => q.type === 'text' ? textField(q) : choices(q.label, `q-${++uid}`, q.options, answers[q.key], v => { answers[q.key] = v; });

  function setError(el, text) {
    const holder = el.closest('.form-field, .form-step');
    let msg = holder.querySelector(':scope > .field-error');
    if (!msg) { if (!text) return; msg = make('p', 'field-error'); msg.id = `err-${++uid}`; holder.append(msg); }
    msg.textContent = text; msg.hidden = !text;
    if (!el.matches('input, textarea')) return;
    if (text) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', msg.id); } else el.removeAttribute('aria-invalid');
  }
  [form.elements.name, form.elements.email, form.elements.message].forEach(el => el.addEventListener('input', () => setError(el, '')));

  // ---- Steps ----
  function pickService(name) {
    const next = SERVICES.find(s => s.name === name) || null;
    if (next !== service) { const site = answers.Website; answers = site ? { Website: site } : {}; plan = ''; }
    service = next;
  }
  function draw() {
    if (step === 'service') {
      panels.service.replaceChildren(choices('What can I help with?', 'service-choice', SERVICES, service?.name, name => { pickService(name); setError(panels.service, ''); progress(); }, true));
      // A click or tap moves on by itself; keyboard users press Continue.
      panels.service.querySelectorAll('.choice-face').forEach(face => face.addEventListener('click', () => setTimeout(() => { if (step === 'service' && service) go(1); }, 220)));
    }
    if (step === 'details') panels.details.replaceChildren(...service.ask.map(question));
    if (step === 'timing') panels.timing.replaceChildren(...TIMING.filter(q => !(q.key === 'Budget' && service.noBudget)).map(question));
    if (step === 'contact') {
      messageLabel.textContent = service.needsMessage ? 'What do you need?' : 'Anything else? (optional)';
      form.elements.message.placeholder = service.needsMessage ? 'Tell me a little about it' : 'Links, ideas or questions';
    }
  }
  function progress() {
    const list = steps(), i = list.indexOf(step);
    eyebrow.textContent = `Step ${i + 1} of ${list.length}`;
    bar.style.setProperty('--done', (i + 1) / list.length);
  }
  function show(name, focus = true) {
    step = name;
    Object.entries(panels).forEach(([key, el]) => { el.hidden = key !== name; });
    const text = service?.title && name === 'details' ? [service.title, service.copy]
      : service?.noBudget && name === 'timing' ? ['When should we start?', 'A rough idea is fine.'] : STEP_TEXT[name];
    [title.textContent, copy.textContent] = text;
    back.hidden = steps().indexOf(name) === 0;
    submitText.textContent = name === 'contact' ? service.send || 'Send Project Enquiry' : 'Continue';
    status.hidden = true;
    draw(); progress();
    dialog.scrollTop = 0;
    if (focus) title.focus({ preventScroll: true });
  }
  const go = by => { const list = steps(); show(list[list.indexOf(step) + by]); };

  function check() {
    const bad = [];
    const need = (el, text) => { if (text) bad.push(el); setError(el, text); };
    if (step === 'service') need(panels.service, service ? '' : 'Please choose one to continue.');
    if (step === 'details') service.ask.filter(q => q.type === 'text').forEach(q => {
      const v = clean(q.el.value);
      if (q.key === 'Website') need(q.el, !v ? (q.required ? 'Please add your website address.' : '') : SITE_RE.test(v) ? '' : 'Please enter a website address, such as example.com.');
      else need(q.el, TAG_RE.test(v) || CTRL_RE.test(v) ? 'Please remove HTML tags or special characters.' : '');
    });
    if (step === 'contact') {
      const { name, email, message } = form.elements, n = clean(name.value), e = clean(email.value), m = message.value.trim();
      need(name, n.length < 2 ? 'Please enter your name (at least 2 characters).' : /[<>]/.test(n) || CTRL_RE.test(n) ? 'Please remove special characters such as < or >.' : '');
      need(email, e.length > 254 || !EMAIL_RE.test(e) || e.includes('..') ? 'Please enter a valid email address.' : '');
      const links = (compose().match(/https?:\/\//gi) || []).length;
      need(message, service.needsMessage && m.length < 10 ? 'Please share a few more details (at least 10 characters).'
        : TAG_RE.test(m) || CTRL_RE.test(m) ? 'Please remove HTML tags or special characters.' : links > 2 ? 'Please include no more than 2 links.' : '');
    }
    if (bad.length) (bad[0].matches('input, textarea') ? bad[0] : bad[0].querySelector('input'))?.focus();
    return !bad.length;
  }
  // The answers become a short, readable list at the top of the message.
  function compose() {
    const lines = plan ? [`Plan: ${plan}`] : [];
    const asked = [...(steps().includes('details') ? service.ask : []), ...(steps().includes('timing') ? TIMING : [])];
    asked.forEach(q => {
      const v = clean(answers[q.key]);
      if (v && !(q.key === 'Budget' && service.noBudget)) lines.push(`${q.key}: ${q.key === 'Website' ? v.replace(/^https?:\/\//i, '') : v}`);
    });
    const note = form.elements.message.value.replace(/\r\n?/g, '\n').trim();
    if (note) lines.push(lines.length ? `\n${note}` : note);
    return lines.join('\n').length < 10 ? `No extra details given. ${lines.join('\n')}`.trim() : lines.join('\n');
  }

  // ---- Sending ----
  const recent = () => { try { return JSON.parse(localStorage.getItem('lp_sub') || '[]').filter(t => Date.now() - t < 3600000); } catch (_) { return []; } };
  function cooldown() {
    const log = recent();
    if (log.length && Date.now() - log[log.length - 1] < 30000) return 'Please wait a few seconds before sending another message.';
    return log.length >= 3 ? 'You have sent several messages recently. Please try again later or email directly.' : '';
  }
  function done(name) {
    openedFor = null;
    form.hidden = true; bar.hidden = true; status.hidden = false;
    eyebrow.textContent = 'All done'; title.textContent = 'Thank you.'; copy.textContent = '';
    status.textContent = `${name ? `${name}, your` : 'Your'} ${service?.title ? 'audit request' : 'enquiry'} is on its way. Saif will get back to you by email soon.`;
    title.focus({ preventScroll: true });
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !check()) return;
    if (step !== 'contact') { go(1); return; }
    const name = clean(form.elements.name.value);
    if (form.elements.website.value) { done(''); return; } // honeypot
    const limited = cooldown();
    status.hidden = false;
    if (limited) { status.textContent = limited; return; }
    const label = submitText.textContent;
    busy = submit.disabled = back.disabled = true;
    submitText.textContent = 'Sending…'; status.textContent = 'Sending…';
    try {
      const response = await fetch(ENDPOINT, {
        method: 'POST', credentials: 'same-origin', referrerPolicy: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ name, email: clean(form.elements.email.value), service: service.name, message: compose(), website: '', elapsed: Date.now() - openedAt })
      });
      let result = {};
      try { result = await response.json(); } catch (_) {}
      if (response.status === 429) throw new Error('rate-limited');
      if (!response.ok || result.ok !== true) throw new Error('rejected');
      try { localStorage.setItem('lp_sub', JSON.stringify([...recent(), Date.now()])); } catch (_) {}
      done(name);
    } catch (error) {
      status.textContent = error.message === 'rate-limited' ? 'Too many messages in a short time. Please try again later or email Saif directly at ' : 'Your message could not be sent just now. Please email Saif directly at ';
      const mail = make('a', '', 'info@looperatech.com');
      mail.href = 'mailto:info@looperatech.com';
      status.append(mail);
    } finally {
      busy = submit.disabled = back.disabled = false;
      submitText.textContent = label;
    }
  });
  back.addEventListener('click', () => go(-1));

  // ---- Opening and closing ----
  // data-service on a button skips the first step; data-plan is added to the message.
  document.querySelectorAll('[data-open-project-form]').forEach(button => button.addEventListener('click', event => {
    event.preventDefault();
    trigger = button;
    const key = `${button.dataset.service || ''}|${button.dataset.plan || ''}`;
    form.hidden = false; bar.hidden = false;
    if (key !== openedFor) { // closed by accident? Reopening the same button keeps the answers.
      openedFor = key; openedAt = Date.now(); answers = {}; service = null;
      form.reset();
      [form.elements.name, form.elements.email, form.elements.message].forEach(el => setError(el, ''));
      pickService(button.dataset.service);
      plan = button.dataset.plan || '';
      step = service ? steps()[1] : 'service';
    }
    if (!dialog.open) dialog.showModal();
    if (typeof lenis !== 'undefined') lenis?.stop();
    show(step);
  }));
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    if (typeof lenis !== 'undefined') lenis?.start();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  });
})();
