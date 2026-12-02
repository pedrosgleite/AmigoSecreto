const STORAGE_KEY = 'amigo-secreto-event-id';
const MAX_PARTICIPANTS = 50;
const MAX_WISHLIST_IMAGE_BYTES = 5 * 1024 * 1024;
const WISHLIST_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const state = {
  event: null,
  participants: [],
  constraints: [],
  assignments: [],
  step: 1,
  editingParticipantId: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const notice = $('#notice');

const errorMessages = {
  EVENT_NOT_FOUND: 'Este evento não foi encontrado.',
  EVENT_NOT_EDITABLE: 'Este evento não pode mais ser editado.',
  EVENT_NOT_DRAWN: 'Este evento ainda não foi sorteado.',
  EVENT_ALREADY_NOTIFIED: 'O sorteio não pode ser refeito porque um ou mais resultados já foram enviados.',
  EVENT_OPERATION_IN_PROGRESS: 'Já existe uma operação em andamento para este evento. Aguarde e tente novamente.',
  PARTICIPANT_LIMIT_REACHED: 'O limite de 50 participantes foi atingido.',
  PARTICIPANT_NOT_FOUND: 'Esta pessoa não foi encontrada no evento.',
  PARTICIPANT_ALREADY_NOTIFIED: 'O contato não pode ser alterado porque o resultado já foi enviado.',
  CONSTRAINT_NOT_FOUND: 'Esta regra não foi encontrada.',
  ASSIGNMENT_NOT_RETRYABLE: 'Este resultado não está pendente nem falhou; não pode ser reenviado.',
  INSUFFICIENT_PARTICIPANTS: 'Adicione pelo menos 3 participantes antes de sortear.',
  MAX_PARTICIPANTS_EXCEEDED: 'O sorteio aceita no máximo 50 participantes.',
  DUPLICATE_PARTICIPANT_NAME: 'Cada pessoa precisa ter um nome diferente.',
  SELF_CONSTRAINT: 'Uma pessoa não pode tirar a si mesma.',
  CONFLICTING_CONSTRAINT: 'Esta regra entra em conflito com outra combinação obrigatória.',
  RECIPROCAL_MUST_DRAW: 'Não é permitido que duas pessoas tirem uma à outra.',
  MULTIPLE_MUST_DRAW_GIVER: 'Uma pessoa já tem outra combinação obrigatória como quem tira.',
  MULTIPLE_MUST_DRAW_TARGET: 'Uma pessoa já foi escolhida em outra combinação obrigatória.',
  IMPOSSIBLE_DRAW: 'As regras atuais não permitem um sorteio válido. Revise as combinações.',
  DUPLICATE_VALUE: 'Já existe uma pessoa com esse nome no evento.',
  IMAGE_STORAGE_UNAVAILABLE: 'O armazenamento de imagens não está configurado.',
  IMAGE_TOO_LARGE: 'A foto deve ter no máximo 5 MB.',
  INVALID_IMAGE_TYPE: 'Escolha uma foto JPEG, PNG ou WebP.',
  INVALID_IMAGE_CONTENT: 'O arquivo selecionado não é uma imagem válida.',
  INVALID_BODY: 'Confira os dados preenchidos e tente novamente.',
  INVALID_JSON: 'Não foi possível ler os dados enviados.',
  EVENT_NOT_DRAWN: 'Faça o sorteio antes de continuar.',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function explainError(error) {
  return errorMessages[error?.message] ?? error?.message ?? 'Ocorreu um erro inesperado.';
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error('Não foi possível conectar à API local. Verifique se o servidor está ativo.');
  }

  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.error ?? `HTTP_${response.status}`);
  }
  return body;
}

function showNotice(message, kind = 'success') {
  notice.textContent = message;
  notice.className = `notice${kind === 'error' ? ' is-error' : kind === 'warning' ? ' is-warning' : ''}`;
  notice.hidden = false;
  notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function clearNotice() {
  notice.hidden = true;
  notice.textContent = '';
  notice.className = 'notice';
}

function setStep(step) {
  if (step > 1 && !state.event) return;
  if (step > 2 && state.participants.length < 3) {
    showNotice('Adicione pelo menos 3 participantes para continuar.', 'warning');
    return;
  }

  state.step = step;
  $$('[data-panel]').forEach((panel) => {
    panel.hidden = Number(panel.dataset.panel) !== step;
  });
  $$('.stepper-item').forEach((button) => {
    const number = Number(button.dataset.step);
    button.classList.toggle('is-current', number === step);
    button.classList.toggle('is-complete', number < step);
    button.disabled = number > 1 && !state.event
      || number > 2 && state.participants.length < 3;
    if (number === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  clearNotice();
  render();
}

function safeDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Data não informada';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(date);
}

function participantById(id) {
  return state.participants.find((participant) => participant.id === id);
}

function renderParticipants() {
  $('#participant-count').textContent = `Participantes: ${state.participants.length} / ${MAX_PARTICIPANTS}`;
  const list = $('#participant-list');
  if (state.participants.length === 0) {
    list.innerHTML = '<div class="empty-state">Sua lista começa com a primeira pessoa que você adicionar.</div>';
  } else {
    list.innerHTML = state.participants.map((participant) => `
      <article class="person-row">
        <div class="person-main">
          <span class="avatar" aria-hidden="true">${escapeHtml(participant.name.trim().charAt(0).toLocaleUpperCase())}</span>
          <div class="person-copy">
            <strong>${escapeHtml(participant.name)}</strong>
            <span>${escapeHtml(participant.contactValue)}</span>
          </div>
        </div>
        <span class="person-channel">${participant.deliveryChannel === 'email' ? 'E-mail' : 'WhatsApp'}</span>
        ${state.event?.status === 'draft'
          ? `<div class="person-actions">
              <button class="person-edit-button" data-edit-participant="${escapeHtml(participant.id)}" type="button" aria-label="Editar ${escapeHtml(participant.name)}">Editar</button>
              <button class="icon-button" data-remove-participant="${escapeHtml(participant.id)}" type="button" aria-label="Remover ${escapeHtml(participant.name)}">×</button>
            </div>`
          : ''}
      </article>
    `).join('');
  }
  $('#participants-next').disabled = state.participants.length < 3;
  $('#participant-form').hidden = state.event?.status !== 'draft'
    || (state.participants.length >= MAX_PARTICIPANTS && !state.editingParticipantId);
  $('#participant-submit-label').textContent = state.editingParticipantId
    ? 'Salvar alterações'
    : 'Adicionar pessoa';
  $('#participant-edit-cancel').hidden = !state.editingParticipantId;
}

function mustDrawConstraints() {
  return state.constraints.filter((constraint) => constraint.type === 'must_draw');
}

function mustDrawGivers() {
  return new Set(mustDrawConstraints().map((constraint) => constraint.giverId));
}

function mustDrawTargets() {
  return new Set(mustDrawConstraints().map((constraint) => constraint.targetId));
}

function reciprocalMustTargets(giverId) {
  return new Set(mustDrawConstraints()
    .filter((constraint) => constraint.targetId === giverId)
    .map((constraint) => constraint.giverId));
}

function renderSelectOptions(
  select,
  { excludeId = '', keepSelected = '', disabledIds = new Set() } = {},
) {
  select.innerHTML = `<option value="">Selecione uma pessoa</option>${state.participants.map((participant) => {
    const disabled = (disabledIds.has(participant.id) && participant.id !== keepSelected)
      || participant.id === excludeId;
    return `<option value="${escapeHtml(participant.id)}"${disabled ? ' disabled' : ''}>${escapeHtml(participant.name)}</option>`;
  }).join('')}`;
}

function renderRules() {
  const mustForm = $('#must-form');
  const cannotForm = $('#cannot-form');
  const editable = state.event?.status === 'draft';
  mustForm.hidden = !editable;
  cannotForm.hidden = !editable;
  const usedMustGivers = mustDrawGivers();
  const usedMustTargets = mustDrawTargets();
  const mustGiver = $('select[name="giverId"]', mustForm);
  const mustTarget = $('select[name="targetId"]', mustForm);
  renderSelectOptions(mustGiver, {
    keepSelected: mustGiver.value,
    disabledIds: usedMustGivers,
  });
  renderSelectOptions(mustTarget, {
    excludeId: mustGiver.value,
    keepSelected: mustTarget.value,
    disabledIds: new Set([...usedMustTargets, ...reciprocalMustTargets(mustGiver.value)]),
  });

  const cannotGiver = $('select[name="giverId"]', cannotForm);
  const cannotTarget = $('select[name="targetId"]', cannotForm);
  renderSelectOptions(cannotGiver, { keepSelected: cannotGiver.value });
  renderSelectOptions(cannotTarget, {
    excludeId: cannotGiver.value,
    keepSelected: cannotTarget.value,
  });

  const renderRuleList = (type, containerId) => {
    const rules = state.constraints.filter((constraint) => constraint.type === type);
    const container = $(containerId);
    container.innerHTML = rules.length
      ? rules.map((rule) => {
        const giver = participantById(rule.giverId)?.name ?? 'Pessoa removida';
        const target = participantById(rule.targetId)?.name ?? 'Pessoa removida';
        const text = type === 'must_draw'
          ? `${giver} tira ${target}`
          : `${giver} não tira ${target}`;
        return `<div class="rule-row"><span>${escapeHtml(text)}</span>${editable
          ? `<button class="icon-button" data-remove-constraint="${escapeHtml(rule.id)}" type="button" aria-label="Remover regra">×</button>`
          : ''}</div>`;
      }).join('')
      : '<div class="empty-state">Nenhuma regra adicionada.</div>';
  };
  renderRuleList('must_draw', '#must-list');
  renderRuleList('cannot_draw', '#cannot-list');
}

function renderDeliveryTable() {
  const dashboard = $('#dashboard');
  const sent = state.assignments.filter((item) => item.deliveryStatus === 'sent').length;
  const failed = state.assignments.filter((item) => item.deliveryStatus === 'failed').length;
  const pending = state.assignments.filter((item) => item.deliveryStatus === 'pending').length;
  const rows = state.assignments.map((assignment) => {
    const participant = participantById(assignment.giverId);
    const statusName = {
      pending: 'Pendente',
      sent: 'Enviado',
      failed: 'Falhou',
    }[assignment.deliveryStatus] ?? 'Desconhecido';
    const contactEditor = assignment.deliveryStatus === 'failed' && participant
      ? `
        <form class="inline-contact" data-retry-assignment="${escapeHtml(assignment.id)}" data-participant-id="${escapeHtml(participant.id)}">
          <select name="deliveryChannel" aria-label="Canal para ${escapeHtml(participant.name)}">
            <option value="email"${participant.deliveryChannel === 'email' ? ' selected' : ''}>E-mail</option>
            <option value="whatsapp"${participant.deliveryChannel === 'whatsapp' ? ' selected' : ''}>WhatsApp</option>
          </select>
          <input name="contactValue" type="${participant.deliveryChannel === 'email' ? 'email' : 'tel'}"${participant.deliveryChannel === 'whatsapp' ? ' pattern="^\\+[1-9]\\d{7,14}" title="Use o formato internacional, por exemplo +5511999999999."' : ''} value="${escapeHtml(participant.contactValue)}" required aria-label="Contato para ${escapeHtml(participant.name)}">
          <button class="button button-secondary" type="submit">Salvar e reenviar</button>
        </form>
      `
      : '';
    return `
      <tr>
        <td><strong>${escapeHtml(participant?.name ?? 'Pessoa não encontrada')}</strong></td>
        <td>${escapeHtml(participant?.deliveryChannel === 'email' ? 'E-mail' : 'WhatsApp')}</td>
        <td><span class="status status-${escapeHtml(assignment.deliveryStatus)}">${statusName}</span>
          ${assignment.deliveryError ? `<div class="table-note">${escapeHtml(assignment.deliveryError)}</div>` : ''}
          ${contactEditor}
        </td>
      </tr>
    `;
  }).join('');

  dashboard.innerHTML = `
    <div class="dashboard-summary">
      <div class="summary-card"><span>Participantes</span><strong>${state.participants.length}</strong></div>
      <div class="summary-card"><span>Enviados</span><strong>${sent}</strong></div>
      <div class="summary-card"><span>Pendentes / falhas</span><strong>${pending + failed}</strong></div>
    </div>
    ${state.assignments.length
      ? `<div class="table-wrap">
          <table class="delivery-table">
            <thead><tr><th>Participante</th><th>Canal</th><th>Envio</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="table-note">O destinatário de cada sorteio não aparece neste painel. WhatsApp está em modo de simulação e não envia mensagens.</p>`
      : '<div class="empty-state">Faça o sorteio para acompanhar os envios por aqui.</div>'}
  `;

  const drawn = Boolean(state.event && state.event.status !== 'draft');
  const hasSent = state.assignments.some((item) => item.deliveryStatus === 'sent');
  const hasUnsent = state.assignments.some((item) => item.deliveryStatus !== 'sent');
  $('#draw-button').hidden = drawn;
  $('#notify-button').hidden = !drawn || !hasUnsent;
  $('#redraw-button').hidden = !drawn || hasSent;
  $('#dashboard-title').textContent = drawn
    ? 'Sorteio realizado!'
    : 'Tudo pronto para sortear?';
  $('#dashboard-subtitle').textContent = drawn
    ? `${state.event.title} · ${safeDate(state.event.eventDate)}`
    : 'Revise as pessoas e faça o sorteio quando estiver tudo certo.';
}

function render() {
  if (state.event) {
    $('#new-event').hidden = false;
    const form = $('#event-form');
    $$('input, button', form).forEach((element) => {
      element.disabled = true;
    });
    $('#event-form button[type="submit"]').textContent = 'Evento criado';
  }
  renderParticipants();
  renderRules();
  renderDeliveryTable();
}

async function refreshEvent() {
  const result = await api(`/events/${encodeURIComponent(state.event.id)}`);
  state.event = result.event;
  state.participants = result.participants;
  state.constraints = result.constraints;
  state.assignments = result.assignments;
  localStorage.setItem(STORAGE_KEY, state.event.id);
  render();
}

function formValues(form) {
  return Object.fromEntries(new FormData(form).entries());
}

$('#event-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  clearNotice();
  const values = formValues(event.currentTarget);
  const date = new Date(`${values.eventDate}T12:00:00.000Z`);
  try {
    state.event = await api('/events', {
      method: 'POST',
      body: JSON.stringify({
        title: values.title,
        organizerName: values.organizerName,
        organizerContact: values.organizerContact,
        eventDate: date.toISOString(),
        budgetInfo: values.budgetInfo || '',
      }),
    });
    state.participants = [];
    state.constraints = [];
    state.assignments = [];
    localStorage.setItem(STORAGE_KEY, state.event.id);
    showNotice('Evento criado. Agora adicione pelo menos 3 participantes.');
    setStep(2);
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

$('#participant-form [name="deliveryChannel"]').addEventListener('change', (event) => {
  const contact = $('#participant-form [name="contactValue"]');
  const isEmail = event.currentTarget.value === 'email';
  contact.type = isEmail ? 'email' : 'tel';
  contact.placeholder = isEmail ? 'pessoa@email.com' : '+5511999999999';
  contact.pattern = isEmail ? '' : '^\\+[1-9]\\d{7,14}$';
  contact.title = isEmail ? '' : 'Use o formato internacional, por exemplo +5511999999999.';
});

$('#participant-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  clearNotice();
  const editingParticipantId = state.editingParticipantId;
  const image = form.elements.wishlistImage.files[0] ?? null;
  if (image && image.size > MAX_WISHLIST_IMAGE_BYTES) {
    showNotice(errorMessages.IMAGE_TOO_LARGE, 'error');
    return;
  }
  if (image && !WISHLIST_IMAGE_TYPES.has(image.type)) {
    showNotice(errorMessages.INVALID_IMAGE_TYPE, 'error');
    return;
  }
  const values = formValues(form);
  delete values.wishlistImage;
  try {
    const eventId = encodeURIComponent(state.event.id);
    let participantId = editingParticipantId;
    if (editingParticipantId) {
      await api(`/events/${eventId}/participants/${encodeURIComponent(editingParticipantId)}`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      });
    } else {
      const participant = await api(`/events/${eventId}/participants`, {
        method: 'POST',
        body: JSON.stringify(values),
      });
      participantId = participant.id;
    }

    if (image) {
      try {
        await api(`/events/${eventId}/participants/${encodeURIComponent(participantId)}/wishlist-image`, {
          method: 'PUT',
          body: image,
          headers: { 'Content-Type': image.type },
        });
      } catch (imageError) {
        if (editingParticipantId) {
          await refreshEvent();
          showNotice(`Os dados foram atualizados, mas a foto não foi substituída: ${explainError(imageError)}`, 'error');
          return;
        }
        try {
          await api(`/events/${eventId}/participants/${encodeURIComponent(participantId)}/wishlist-image`, {
            method: 'DELETE',
          });
          await api(`/events/${eventId}/participants/${encodeURIComponent(participantId)}`, {
            method: 'DELETE',
          });
        } catch (cleanupError) {
          form.reset();
          await refreshEvent();
          showNotice(`A pessoa foi adicionada, mas não foi possível salvar a foto nem desfazer a inclusão: ${explainError(cleanupError)}`, 'error');
          return;
        }
        throw imageError;
      }
    }
    state.editingParticipantId = null;
    form.reset();
    $('#participant-form [name="contactValue"]').type = 'email';
    $('#participant-image-status').hidden = true;
    await refreshEvent();
    showNotice(editingParticipantId ? 'Participante atualizado.' : 'Pessoa adicionada à lista.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

function startEditingParticipant(participantId) {
  const participant = participantById(participantId);
  if (!participant) return;

  const form = $('#participant-form');
  state.editingParticipantId = participant.id;
  form.elements.name.value = participant.name;
  form.elements.deliveryChannel.value = participant.deliveryChannel;
  form.elements.contactValue.value = participant.contactValue;
  form.elements.wishlist.value = participant.wishlist;
  form.elements.wishlistImage.value = '';
  $('#participant-image-status').hidden = !participant.wishlistImageKey;
  form.elements.deliveryChannel.dispatchEvent(new Event('change', { bubbles: true }));
  renderParticipants();
  form.elements.name.focus();
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

$('#participant-edit-cancel').addEventListener('click', () => {
  state.editingParticipantId = null;
  $('#participant-form').reset();
  $('#participant-form [name="contactValue"]').type = 'email';
  $('#participant-image-status').hidden = true;
  renderParticipants();
  clearNotice();
});

$('#participant-list').addEventListener('click', async (event) => {
  const editButton = event.target.closest('[data-edit-participant]');
  if (editButton) {
    startEditingParticipant(editButton.dataset.editParticipant);
    return;
  }

  const button = event.target.closest('[data-remove-participant]');
  if (!button) return;
  try {
    await api(`/events/${encodeURIComponent(state.event.id)}/participants/${encodeURIComponent(button.dataset.removeParticipant)}`, {
      method: 'DELETE',
    });
    if (state.editingParticipantId === button.dataset.removeParticipant) {
      state.editingParticipantId = null;
      $('#participant-form').reset();
      $('#participant-image-status').hidden = true;
    }
    await refreshEvent();
    showNotice('Pessoa removida da lista.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

function updateConstraintTarget(form, { mustDraw = false } = {}) {
  const giver = $('select[name="giverId"]', form);
  const target = $('select[name="targetId"]', form);
  const reciprocalTargets = mustDraw ? reciprocalMustTargets(giver.value) : new Set();
  if (target.value === giver.value || reciprocalTargets.has(target.value)) target.value = '';
  renderSelectOptions(target, {
    excludeId: giver.value,
    keepSelected: target.value,
    disabledIds: mustDraw
      ? new Set([...mustDrawTargets(), ...reciprocalTargets])
      : new Set(),
  });
}

$('#must-form [name="giverId"]').addEventListener('change', () => {
  updateConstraintTarget($('#must-form'), { mustDraw: true });
});
$('#cannot-form [name="giverId"]').addEventListener('change', () => {
  updateConstraintTarget($('#cannot-form'));
});

$('#must-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  if (!values.giverId || !values.targetId || values.giverId === values.targetId) {
    showNotice('Escolha duas pessoas diferentes para a combinação.', 'error');
    return;
  }
  const mustRules = mustDrawConstraints();
  if (mustRules.some((rule) => rule.giverId === values.giverId)) {
    showNotice('Esta pessoa já tem uma combinação obrigatória como quem tira.', 'error');
    return;
  }
  if (mustRules.some((rule) => rule.targetId === values.targetId)) {
    showNotice('Esta pessoa já foi escolhida em outra combinação obrigatória.', 'error');
    return;
  }
  if (mustRules.some((rule) =>
    rule.giverId === values.targetId && rule.targetId === values.giverId)) {
    showNotice(errorMessages.RECIPROCAL_MUST_DRAW, 'error');
    return;
  }
  try {
    await api(`/events/${encodeURIComponent(state.event.id)}/constraints`, {
      method: 'POST',
      body: JSON.stringify({ ...values, type: 'must_draw' }),
    });
    form.reset();
    await refreshEvent();
    showNotice('Combinação obrigatória adicionada.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

$('#cannot-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = formValues(form);
  if (!values.giverId || !values.targetId || values.giverId === values.targetId) {
    showNotice('Escolha duas pessoas diferentes para a restrição.', 'error');
    return;
  }
  let firstConstraint;
  try {
    firstConstraint = await api(`/events/${encodeURIComponent(state.event.id)}/constraints`, {
      method: 'POST',
      body: JSON.stringify({
        giverId: values.giverId,
        targetId: values.targetId,
        type: 'cannot_draw',
      }),
    });
    if (form.elements.bothWays.checked) {
      try {
        await api(`/events/${encodeURIComponent(state.event.id)}/constraints`, {
          method: 'POST',
          body: JSON.stringify({
            giverId: values.targetId,
            targetId: values.giverId,
            type: 'cannot_draw',
          }),
        });
      } catch (error) {
        await api(`/events/${encodeURIComponent(state.event.id)}/constraints/${encodeURIComponent(firstConstraint.id)}`, {
          method: 'DELETE',
        });
        throw error;
      }
    }
    form.reset();
    await refreshEvent();
    showNotice('Restrição adicionada.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

document.addEventListener('click', async (event) => {
  const removeButton = event.target.closest('[data-remove-constraint]');
  if (removeButton) {
    try {
      await api(`/events/${encodeURIComponent(state.event.id)}/constraints/${encodeURIComponent(removeButton.dataset.removeConstraint)}`, {
        method: 'DELETE',
      });
      await refreshEvent();
      showNotice('Regra removida.');
    } catch (error) {
      showNotice(explainError(error), 'error');
    }
    return;
  }
  const stepButton = event.target.closest('[data-step], [data-next], [data-previous]');
  if (!stepButton || stepButton.disabled) return;
  const destination = stepButton.dataset.step ?? stepButton.dataset.next ?? stepButton.dataset.previous;
  if (destination) setStep(Number(destination));
});

$('#draw-button').addEventListener('click', async () => {
  try {
    const result = await api(`/events/${encodeURIComponent(state.event.id)}/draw`, { method: 'POST' });
    await refreshEvent();
    setStep(4);
    showNotice(`Sorteio realizado para ${result.assignmentsCount} participantes. Os pares permanecem ocultos.`);
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

$('#notify-button').addEventListener('click', async () => {
  const button = $('#notify-button');
  button.disabled = true;
  try {
    const result = await api(`/events/${encodeURIComponent(state.event.id)}/notify`, { method: 'POST' });
    await refreshEvent();
    const simulationMessage = result.simulated
      ? ` ${result.simulated} envio(s) de WhatsApp foram simulados, não enviados.`
      : '';
    showNotice(`Envios concluídos: ${result.sent} enviado(s), ${result.failed} falha(s), ${result.attempted} tentativa(s).${simulationMessage}`);
  } catch (error) {
    showNotice(explainError(error), 'error');
  } finally {
    button.disabled = false;
  }
});

$('#dashboard').addEventListener('submit', async (event) => {
  const form = event.target.closest('[data-retry-assignment]');
  if (!form) return;
  event.preventDefault();
  const values = formValues(form);
  const assignmentId = form.dataset.retryAssignment;
  const participantId = form.dataset.participantId;
  try {
    await api(`/events/${encodeURIComponent(state.event.id)}/participants/${encodeURIComponent(participantId)}/contact`, {
      method: 'PATCH',
      body: JSON.stringify({
        deliveryChannel: values.deliveryChannel,
        contactValue: values.contactValue,
      }),
    });
    const result = await api(`/events/${encodeURIComponent(state.event.id)}/assignments/${encodeURIComponent(assignmentId)}/resend`, {
      method: 'POST',
    });
    await refreshEvent();
    showNotice(result.sent
      ? 'Contato atualizado e resultado reenviado.'
      : 'Contato atualizado. O provedor não confirmou o envio; confira o status e tente novamente.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

$('#dashboard').addEventListener('change', (event) => {
  const form = event.target.closest('[data-retry-assignment]');
  if (!form || event.target.name !== 'deliveryChannel') return;
  const contact = form.elements.contactValue;
  const isEmail = event.target.value === 'email';
  contact.type = isEmail ? 'email' : 'tel';
  contact.placeholder = isEmail ? 'pessoa@email.com' : '+5511999999999';
  contact.pattern = isEmail ? '' : '^\\+[1-9]\\d{7,14}$';
});

$('#redraw-button').addEventListener('click', () => $('#redraw-dialog').showModal());
$('#redraw-dialog').addEventListener('close', async (event) => {
  if (event.currentTarget.returnValue !== 'confirm') return;
  try {
    await api(`/events/${encodeURIComponent(state.event.id)}/redraw`, { method: 'POST' });
    await refreshEvent();
    showNotice('Novo sorteio realizado. Nenhum resultado foi revelado.');
  } catch (error) {
    showNotice(explainError(error), 'error');
  }
});

$('#new-event').addEventListener('click', () => $('#new-event-dialog').showModal());
$('#new-event-dialog').addEventListener('close', (event) => {
  if (event.currentTarget.returnValue !== 'confirm') return;
  localStorage.removeItem(STORAGE_KEY);
  window.location.reload();
});

async function initialize() {
  render();
  const savedEventId = localStorage.getItem(STORAGE_KEY);
  if (!savedEventId) return;
  try {
    const result = await api(`/events/${encodeURIComponent(savedEventId)}`);
    state.event = result.event;
    state.participants = result.participants;
    state.constraints = result.constraints;
    state.assignments = result.assignments;
    setStep(state.event.status === 'draft' ? 2 : 4);
  } catch (error) {
    if (error.message === 'EVENT_NOT_FOUND') {
      localStorage.removeItem(STORAGE_KEY);
      showNotice('O evento salvo não existe mais. Você pode iniciar um novo evento.', 'warning');
      return;
    }
    $('#event-form').hidden = true;
    showNotice('Não foi possível carregar o evento salvo. Verifique a API local e recarregue a página.', 'error');
  }
}

initialize();
