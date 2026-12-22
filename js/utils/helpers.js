/**
 * Utilitários compartilhados, regras de governança multi-pastoral (N:N),
 * matriz dinâmica de permissões, contagem regressiva de datas, detecção de conflitos,
 * prazos de formulários, tags coloridas de pastorais, modais e CSV.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// --- Governança & Isolamento Multi-Pastoral (N:N) ---

export function isGeneralAdmin(user) {
  return Boolean(user?.isGeneralAdmin);
}

export function getUserMemberships(user) {
  return Array.isArray(user?.memberships) ? user.memberships : [];
}

// --- Contas Compartilhadas / Familiares (Irmãos) ---

export function getAccountMembers(user) {
  if (!user) return [];
  if (Array.isArray(user.familyMembers) && user.familyMembers.length > 0) {
    return user.familyMembers;
  }
  return [{ id: user.id, name: user.name || '', birthDate: user.birthDate || '' }];
}

export function isFamilyAccount(user) {
  return getAccountMembers(user).length > 1;
}

export function renderFamilyAccountBadge(user, { compact = false } = {}) {
  const members = getAccountMembers(user);
  if (members.length <= 1) return '';
  return `
    <span class="inline-flex items-center gap-1 ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'} rounded-full font-bold bg-amber-100 text-[#78350F] border border-amber-300">
      <i data-lucide="users" class="w-3 h-3"></i>
      Conta Familiar (${members.length} irmãos)
    </span>
  `;
}

/**
 * Retorna a paleta determinística (pela ordem dos integrantes na Conta Familiar):
 * 0 -> Dourado Suave | 1 -> Terracota / Vinho Suave | 2 -> Verde Oliva Suave
 */
export function getFamilyMemberTheme(user, memberId) {
  const members = getAccountMembers(user);
  const rawIdx = members.findIndex((m) => m.id === memberId);
  const index = rawIdx >= 0 ? rawIdx : 0;
  const member = members[index] || members[0] || { id: memberId, name: user?.name || 'Integrante' };
  const paletteIdx = index % 3;
  const firstName = getFirstName(member.name);
  const initial = (firstName.charAt(0) || 'I').toUpperCase();
  return {
    index,
    paletteIdx,
    className: `family-member-pill family-member-pill-${paletteIdx}`,
    initial,
    name: member.name,
    firstName,
  };
}

export function renderFamilyMemberPill(user, memberId, { compact = false, fallbackName = '' } = {}) {
  if (!isFamilyAccount(user)) return '';
  const theme = getFamilyMemberTheme(user, memberId);
  const displayName = theme.name || fallbackName || 'Integrante';
  const initial = (getFirstName(displayName).charAt(0) || theme.initial || 'I').toUpperCase();
  return `
    <span class="${theme.className}${compact ? ' family-member-pill-compact' : ''}">
      <span class="family-member-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
      <span>${escapeHtml(displayName)}</span>
    </span>
  `;
}

export function renderFamilyMembersLegend(user) {
  const members = getAccountMembers(user);
  if (members.length <= 1) return '';
  return `
    <span class="inline-flex items-center gap-1.5 flex-wrap">
      ${members.map((m) => renderFamilyMemberPill(user, m.id, { compact: true })).join('')}
    </span>
  `;
}

/**
 * Verifica se um integrante específico (conta individual ou irmão de Conta Familiar)
 * pertence à pastoral informada.
 * - Conta individual (1 integrante): memberships da conta autoriza todas as suas pastorais (multi-pastoral).
 * - Conta Familiar (2+ irmãos): respeita o cadastro individual (pastoralIds / pastoralId) de cada irmão.
 */
export function doesMemberBelongToPastoral(user, member, pastoralId) {
  if (!pastoralId || pastoralId === 'all') return true;
  if (!user) return false;
  const userHasPastoral = getUserMemberships(user).some((ms) => ms.pastoralId === pastoralId);
  const members = getAccountMembers(user);
  if (members.length <= 1) {
    if (Array.isArray(member?.pastoralIds) && member.pastoralIds.length > 0) {
      return member.pastoralIds.includes(pastoralId) || userHasPastoral;
    }
    return userHasPastoral || member?.pastoralId === pastoralId;
  }
  if (Array.isArray(member?.pastoralIds) && member.pastoralIds.length > 0) {
    return member.pastoralIds.includes(pastoralId);
  }
  if (member?.pastoralId) {
    return member.pastoralId === pastoralId;
  }
  return userHasPastoral;
}

/**
 * Retorna a lista de integrantes elegíveis da conta logada (individual ou Conta Familiar)
 * que pertencem à pastoral da vaga aberta e ainda NÃO estão escalados NAQUELA MESMA PASTORAL
 * nesta celebração (chave composta: integranteId + pastoralId).
 */
export function getEligibleMembersForVacancy(user, schedule, vacancy) {
  if (!user || !schedule || !vacancy || Number(vacancy.quantidade) <= 0) return [];
  const targetPid = vacancy.pastoralId;
  if (!targetPid) return [];

  const assignedInSamePastoral = new Set(
    (schedule.assignments || []).map(
      (a) => `${a.memberId || a.userId}::${a.pastoralId || schedule.pastoralId || ''}`,
    ),
  );
  const members = getAccountMembers(user);

  return members
    .filter((m) => {
      if (!doesMemberBelongToPastoral(user, m, targetPid)) return false;
      if (assignedInSamePastoral.has(`${m.id}::${targetPid}`)) return false;
      return true;
    })
    .map((m) => ({
      accountId: user.id,
      memberId: m.id,
      name: m.name,
    }));
}

/**
 * Formata o selo visual de vaga em aberto (ex: "🟡 Faltam 2 Coroinhas (Altar)" / "🟡 Falta 1 Acólito (Credência)").
 */
export function formatVacancyBadgeText(vacancy, pastoralMap = {}) {
  const qty = Math.max(1, parseInt(vacancy?.quantidade, 10) || 1);
  const rawName =
    vacancy?.pastoralNome ||
    pastoralMap[vacancy?.pastoralId]?.shortName ||
    pastoralMap[vacancy?.pastoralId]?.name ||
    'Integrante';
  const singularName = qty === 1 && rawName.endsWith('s') ? rawName.slice(0, -1) : rawName;
  const verb = qty === 1 ? 'Falta' : 'Faltam';
  const rolePart = vacancy?.funcao ? ` (${vacancy.funcao})` : '';
  return `🟡 ${verb} ${qty} ${singularName}${rolePart}`;
}

export function resolveAssignedMemberName(userMap, userId, memberId) {
  const acc = userMap[userId];
  if (!acc) return 'Membro não encontrado';
  const members = getAccountMembers(acc);
  const target = members.find((m) => m.id === memberId) || members[0];
  return target?.name || acc.name;
}

/**
 * Retorna os irmãos vinculados na mesma Conta Familiar de um integrante,
 * junto com a pastoral específica de cada irmão (para apoio à conciliação em escalas).
 */
export function getLinkedSiblingsInfo(userMap, accountId, memberId, pastoralMap = {}) {
  const acc = userMap[accountId];
  if (!acc) return [];
  const members = getAccountMembers(acc);
  if (members.length <= 1) return [];
  const accDefaultPid = getUserMemberships(acc)[0]?.pastoralId || '';
  return members
    .filter((m) => m.id !== (memberId || members[0].id))
    .map((sib) => {
      const pid = sib.pastoralId || accDefaultPid;
      const p = pastoralMap[pid];
      return {
        id: sib.id,
        accountId: acc.id,
        name: sib.name,
        pastoralId: pid,
        pastoralShortName: p?.shortName || p?.name || '',
        pastoralColor: p?.color || '#B45309',
      };
    });
}

export function getOpenSubstitutionsForUser(user, schedules, pastorals) {
  if (!user) return [];
  const todayISO = getTodayISO();
  const userPastoralIds = new Set(getMemberPastoralIds(user, pastorals));
  const open = [];

  schedules.forEach((sch) => {
    if (sch.date < todayISO) return;
    (sch.assignments || []).forEach((asg) => {
      if (!asg.substitutionRequested) return;
      if (asg.userId === user.id) return; // Não mostra pedidos feitos pelo próprio usuário no banner de colegas
      const pid = asg.pastoralId || sch.pastoralId;
      if (isGeneralAdmin(user) || userPastoralIds.has(pid)) {
        open.push({ schedule: sch, assignment: asg, pastoralId: pid });
      }
    });
  });

  return open.sort((a, b) =>
    `${a.schedule.date}T${a.schedule.time}`.localeCompare(`${b.schedule.date}T${b.schedule.time}`),
  );
}

/**
 * Encontra todas as atribuições da MESMA Conta Familiar na mesma celebração (data + horário + local)
 * que ainda não possuem pedido de substituição aberto, permitindo solicitar troca dos irmãos juntos.
 */
export function findSiblingAssignmentsInSameCelebration(schedules, scheduleId, assignmentId) {
  const primarySch = (schedules || []).find((s) => s.id === scheduleId);
  const primaryAsg = primarySch?.assignments?.find((a) => a.id === assignmentId);
  if (!primarySch || !primaryAsg) return { primary: null, companions: [] };

  const normLoc = (v) => String(v || '').trim().toLowerCase();
  const targetLoc = normLoc(primarySch.location);
  const companions = [];

  (schedules || []).forEach((s) => {
    if (s.date !== primarySch.date || s.time !== primarySch.time) return;
    if (normLoc(s.location) !== targetLoc) return;
    (s.assignments || []).forEach((a) => {
      if (a.id === primaryAsg.id && s.id === primarySch.id) return;
      if (a.userId !== primaryAsg.userId) return;
      if (a.substitutionRequested) return;
      companions.push({ schedule: s, assignment: a });
    });
  });

  return {
    primary: { schedule: primarySch, assignment: primaryAsg },
    companions,
  };
}

/**
 * Para uma Conta Familiar que vai ASSUMIR uma substituição, encontra se existem 2+ pedidos de troca
 * abertos na mesma celebração (priorizando irmãos da mesma família solicitante) que os irmãos da
 * conta aceitante podem cobrir de uma vez, já sugerindo o pareamento inteligente por pastoral.
 */
export function findSiblingOpenSubstitutionsToAccept(schedules, scheduleId, assignmentId, acceptingUser) {
  const primarySch = (schedules || []).find((s) => s.id === scheduleId);
  const primaryAsg = primarySch?.assignments?.find((a) => a.id === assignmentId);
  if (!primarySch || !primaryAsg || !acceptingUser) {
    return { primarySlot: null, comboSlots: [], acceptingMembers: [] };
  }

  const acceptingMembers = getAccountMembers(acceptingUser);
  const normLoc = (v) => String(v || '').trim().toLowerCase();
  const targetLoc = normLoc(primarySch.location);

  // Coleta atribuições já ocupadas pela conta aceitante na mesma celebração (chave composta memberId::pastoralId)
  const alreadyAssignedKeys = new Set();
  const openSlots = [];

  (schedules || []).forEach((s) => {
    if (s.date !== primarySch.date || s.time !== primarySch.time) return;
    if (normLoc(s.location) !== targetLoc) return;
    (s.assignments || []).forEach((a) => {
      const pid = a.pastoralId || s.pastoralId;
      if (a.userId === acceptingUser.id) {
        alreadyAssignedKeys.add(`${a.memberId || a.userId}::${pid}`);
        return;
      }
      if (!a.substitutionRequested) return;
      const isPrimary = s.id === primarySch.id && a.id === primaryAsg.id;
      const sameRequesterFamily = a.userId === primaryAsg.userId;
      const eligibleMembers = acceptingMembers.filter(
        (m) => doesMemberBelongToPastoral(acceptingUser, m, pid) && !alreadyAssignedKeys.has(`${m.id}::${pid}`),
      );
      openSlots.push({
        schedule: s,
        assignment: a,
        pastoralId: pid,
        isPrimary,
        sameRequesterFamily,
        eligibleMembers,
      });
    });
  });

  // Ordena: slot clicado primeiro, depois irmãos da mesma família solicitante, depois demais vagas abertas na missa
  openSlots.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.sameRequesterFamily !== b.sameRequesterFamily) return a.sameRequesterFamily ? -1 : 1;
    return a.eligibleMembers.length - b.eligibleMembers.length;
  });

  const primarySlot = openSlots.find((s) => s.isPrimary) || null;
  if (!primarySlot || acceptingMembers.length < 2) {
    return { primarySlot, comboSlots: [], acceptingMembers };
  }

  // Pareamento guloso: garante que cada irmão da família aceitante cubra um slot compatível sem repetir irmão na mesma pastoral
  // Para melhor pareamento em famílias inter-pastorais (ex: Alice Coroinhas + Marina Acólitos), prioriza slots com menos candidatos
  const candidatePool = openSlots.filter((s) => s.eligibleMembers.length > 0);
  if (candidatePool.length < 2) {
    return { primarySlot, comboSlots: [], acceptingMembers };
  }

  // Preferir primeiro o conjunto da mesma família solicitante se tiver >= 2 vagas elegíveis
  const sameFamilyEligible = candidatePool.filter((s) => s.sameRequesterFamily);
  const workingPool = sameFamilyEligible.length >= 2 ? sameFamilyEligible : candidatePool;

  const sortedForMatch = workingPool.slice().sort((a, b) => {
    if (a.eligibleMembers.length !== b.eligibleMembers.length) {
      return a.eligibleMembers.length - b.eligibleMembers.length;
    }
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return 0;
  });

  const usedMemberIds = new Set();
  const matched = [];
  for (const slot of sortedForMatch) {
    const pick = slot.eligibleMembers.find((m) => !usedMemberIds.has(m.id));
    if (!pick) continue;
    usedMemberIds.add(pick.id);
    matched.push({ ...slot, suggestedMemberId: pick.id });
    if (matched.length >= acceptingMembers.length) break;
  }

  // Garante que o slot clicado esteja incluído e listado primeiro
  const hasPrimary = matched.some((m) => m.isPrimary);
  const comboSlots =
    matched.length >= 2 && hasPrimary
      ? matched.sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : 0))
      : [];

  return { primarySlot, comboSlots, acceptingMembers };
}

export function getCoordinatedPastoralIds(user, allPastorals = []) {
  if (!user) return [];
  if (isGeneralAdmin(user)) return allPastorals.map((p) => p.id);
  return getUserMemberships(user)
    .filter((m) => m.role === 'Coordenador')
    .map((m) => m.pastoralId);
}

export function getMemberPastoralIds(user, allPastorals = []) {
  if (!user) return [];
  if (isGeneralAdmin(user)) return allPastorals.map((p) => p.id);
  return Array.from(new Set(getUserMemberships(user).map((m) => m.pastoralId)));
}

export function isAnyCoordinator(user) {
  if (!user) return false;
  return isGeneralAdmin(user) || getUserMemberships(user).some((m) => m.role === 'Coordenador');
}

export function canManagePastoral(user, pastoralId) {
  if (!user) return false;
  if (isGeneralAdmin(user)) return true;
  if (!pastoralId || pastoralId === 'all') return false;
  return getUserMemberships(user).some((m) => m.pastoralId === pastoralId && m.role === 'Coordenador');
}

export function canManageAnyOfPastorals(user, pastoralIds = []) {
  if (!user) return false;
  if (isGeneralAdmin(user)) return true;
  return (pastoralIds || []).some((pid) => canManagePastoral(user, pid));
}

export function canManageSchedule(user, schedule) {
  if (!user || !schedule) return false;
  if (isGeneralAdmin(user)) return true;
  if (canManagePastoral(user, schedule.pastoralId)) return true;
  return (schedule.assignments || []).some((a) => canManagePastoral(user, a.pastoralId));
}

// --- Matriz Dinâmica de Permissões ---

export function hasPermission(user, permKey, permissionsMatrix) {
  if (!user) return false;
  if (isGeneralAdmin(user)) return true;
  if (!permissionsMatrix) return false;
  if (isAnyCoordinator(user)) {
    return Boolean(permissionsMatrix.coordinator?.[permKey]);
  }
  return Boolean(permissionsMatrix.member?.[permKey]);
}

// --- Visibilidade Estrita por Pastoral (N:N) ---

export function isPastoralScopedItemVisible(itemPastoralIds, user, allPastorals = []) {
  if (!user) return false;
  if (isGeneralAdmin(user)) return true;
  const targets = Array.isArray(itemPastoralIds) && itemPastoralIds.length > 0 ? itemPastoralIds : ['all'];
  if (targets.includes('all')) return true;
  const userIds = new Set(getMemberPastoralIds(user, allPastorals));
  return targets.some((pid) => userIds.has(pid));
}

// --- Prazo de Formulários ---

export function isFormClosed(form) {
  if (!form) return true;
  if (!form.active) return true;
  if (form.deadline) {
    const dt = new Date(form.deadline);
    if (!Number.isNaN(dt.getTime()) && dt.getTime() <= Date.now()) {
      return true;
    }
  }
  return false;
}

export function isFormExpiredByDeadline(form) {
  if (!form?.deadline) return false;
  const dt = new Date(form.deadline);
  return !Number.isNaN(dt.getTime()) && dt.getTime() <= Date.now();
}

export function getFormTargetUsers(form, allUsers = []) {
  const targets = form?.pastoralIds || ['all'];
  return allUsers.filter((u) => {
    if (u.status !== 'Ativo' || u.isGeneralAdmin) return false;
    if (targets.includes('all')) return true;
    return getUserMemberships(u).some((m) => targets.includes(m.pastoralId));
  });
}

// --- Contagem Regressiva de Datas ---

export function getCountdownBadge(isoDate) {
  if (!isoDate) return { label: '—', cls: 'bg-stone-100 text-stone-600 border-stone-200', diffDays: 0 };
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const [y, m, d] = isoDate.split('-').map(Number);
  const targetStart = new Date(y, m - 1, d);
  const diffDays = Math.round((targetStart.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return { label: 'Hoje', cls: 'bg-[#D97706] text-white border-[#B45309] shadow-xs', diffDays };
  }
  if (diffDays === 1) {
    return { label: 'Amanhã', cls: 'bg-amber-100 text-[#92400E] border-amber-400', diffDays };
  }
  if (diffDays > 1) {
    return { label: `Em ${diffDays} dias`, cls: 'bg-[#F5EFE6] text-[#4E342E] border-[#D7C4B2]', diffDays };
  }
  return { label: 'Realizada', cls: 'bg-stone-100 text-stone-500 border-stone-200', diffDays };
}

export function getUserRoleSummary(user, pastorals = []) {
  if (!user) return { label: '', badgeClass: 'bg-[#F5EFE6] text-[#5D4037] border-[#E6DACE]' };
  if (isGeneralAdmin(user)) {
    return {
      label: 'Coordenação Geral',
      badgeClass: 'bg-amber-100 text-[#92400E] border-amber-400',
    };
  }
  const coordIds = getCoordinatedPastoralIds(user, pastorals);
  if (coordIds.length > 0) {
    const first = getFirstName(user.name).toLowerCase();
    const title = first.endsWith('a') ? 'Coordenadora' : 'Coordenador';
    return {
      label: coordIds.length === 1 ? title : `${title} (${coordIds.length})`,
      badgeClass: 'bg-[#4E342E] text-amber-300 border-[#3E2723]',
    };
  }
  const memberCount = getUserMemberships(user).length;
  return {
    label: memberCount > 1 ? `Membro (${memberCount} pastorais)` : 'Membro',
    badgeClass: 'bg-[#F5EFE6] text-[#4E342E] border-[#D7C4B2]',
  };
}

export function renderPastoralPill(pastoral, { compact = false } = {}) {
  if (!pastoral) {
    return `<span class="inline-flex items-center gap-1.5 ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'} rounded-full font-bold bg-[#F5EFE6] text-[#5D4037] border border-[#E6DACE]">Toda a Paróquia</span>`;
  }
  const color = pastoral.color || '#5D4037';
  const label = pastoral.shortName || pastoral.name;
  return `
    <span class="inline-flex items-center gap-1.5 ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'} rounded-full font-bold border"
      style="background-color: ${escapeHtml(color)}18; color: ${escapeHtml(color)}; border-color: ${escapeHtml(color)}44;">
      <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background-color: ${escapeHtml(color)};"></span>
      ${escapeHtml(label)}
    </span>
  `;
}

export function renderPastoralPillsList(pastoralIds, pastoralMap, { compact = false } = {}) {
  const list = Array.isArray(pastoralIds) && pastoralIds.length > 0 ? pastoralIds : ['all'];
  if (list.includes('all')) return renderPastoralPill(null, { compact });
  return list.map((pid) => renderPastoralPill(pastoralMap[pid], { compact })).join('');
}

// --- Detecção Amigável de Conflitos de Horário ---

export function buildUserTimeSlotIndex(schedules) {
  // Conta em quantas escalas DISTINTAS no mesmo dia/horário o integrante aparece
  // (assim, acumular Acólito + Coordenador de Plantão na MESMA missa não gera falso conflito)
  const scheduleSets = {};
  schedules.forEach((sch) => {
    (sch.assignments || []).forEach((asg) => {
      const personKey = asg.memberId || asg.userId;
      const key = `${personKey}|${sch.date}|${sch.time}`;
      if (!scheduleSets[key]) scheduleSets[key] = new Set();
      scheduleSets[key].add(sch.id);
    });
  });
  const counts = {};
  Object.entries(scheduleSets).forEach(([k, set]) => {
    counts[k] = set.size;
  });
  return counts;
}

export function hasTimeConflict(slotIndex, personId, date, time) {
  return (slotIndex[`${personId}|${date}|${time}`] || 0) > 1;
}

export function findConflictsForMember(schedules, personId, date, time, excludeScheduleId = null) {
  if (!personId || !date || !time) return [];
  const matches = [];
  schedules.forEach((sch) => {
    if (excludeScheduleId && sch.id === excludeScheduleId) return;
    if (sch.date !== date || sch.time !== time) return;
    (sch.assignments || []).forEach((asg) => {
      const asgPerson = asg.memberId || asg.userId;
      if (asgPerson === personId) {
        matches.push({ schedule: sch, assignment: asg });
      }
    });
  });
  return matches;
}

// --- Formatação e UI ---

export function getFirstName(fullName) {
  return (fullName || '').trim().split(/\s+/)[0] || 'Usuário';
}

export function getInitials(fullName) {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getTodayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDaysToTodayISO(days = 0) {
  const d = new Date();
  d.setDate(d.getDate() + Number(days || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Avalia se um aviso deve aparecer no Início (Dashboard) na data atual
 * e retorna a etiqueta visual padronizada para a tela de Avisos e Dashboard.
 */
export function getNoticeDashboardStatus(notice, todayISO = getTodayISO()) {
  const rawUntil = String(notice?.exibirDashboardAte || '').trim();
  const until = /^\d{4}-\d{2}-\d{2}$/.test(rawUntil) ? rawUntil : null;
  const pinned = Boolean(notice?.pinned);

  if (until) {
    if (todayISO <= until) {
      return {
        active: true,
        expired: false,
        until,
        label: `📌 No Dashboard até ${formatDateBR(until)}`,
      };
    }
    return {
      active: false,
      expired: true,
      until,
      label: `⏳ Encerrado no Dashboard em ${formatDateBR(until)}`,
    };
  }

  if (pinned) {
    return {
      active: true,
      expired: false,
      until: null,
      label: '📌 Fixado no Dashboard',
    };
  }

  return {
    active: false,
    expired: false,
    until: null,
    label: '',
  };
}

export function formatDateBR(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function formatDateTimeBR(isoDateTime) {
  if (!isoDateTime) return '—';
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return isoDateTime;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatWeekdayBR(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const label = dt.toLocaleDateString('pt-BR', { weekday: 'long' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function cleanPhoneForWhatsApp(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.startsWith('55') ? digits : `55${digits}`;
}

export const MONTHS_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

export function getStatusBadgeClass(status) {
  switch (status) {
    case 'Ativo':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'Inativo':
      return 'bg-stone-100 text-stone-600 border-stone-200';
    case 'Bloqueado':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-stone-100 text-stone-700 border-stone-200';
  }
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const palette = {
    success: 'bg-[#3E2723] text-white border-amber-500/70',
    error: 'bg-red-800 text-white border-red-400',
    info: 'bg-[#4E342E] text-white border-amber-400/60',
  };
  const icon = type === 'error' ? 'alert-circle' : type === 'info' ? 'info' : 'check-circle-2';
  const iconColor = type === 'error' ? 'text-white' : 'text-amber-400';

  const el = document.createElement('div');
  el.className = `pointer-events-auto animate-toast-in flex items-center gap-3 px-4 py-3 rounded-xl border shadow-lg text-sm font-medium ${palette[type] || palette.success}`;
  el.innerHTML = `
    <i data-lucide="${icon}" class="w-4 h-4 shrink-0 ${iconColor}"></i>
    <span class="leading-snug">${escapeHtml(message)}</span>
  `;
  container.appendChild(el);
  refreshIcons();

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

export function openModal({ title, bodyHtml, maxWidth = 'max-w-xl', onMount }) {
  const root = document.getElementById('modal-root');
  const dialog = document.getElementById('modal-dialog');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!root || !dialog || !titleEl || !bodyEl) return;

  dialog.className = `bg-[#FDFBF7] rounded-2xl shadow-2xl border border-[#E6DACE] w-full ${maxWidth} my-8 overflow-hidden animate-modal-in`;
  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;

  root.classList.remove('hidden');
  root.classList.add('flex');
  refreshIcons();

  if (typeof onMount === 'function') {
    onMount(bodyEl);
  }
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.classList.remove('flex');
}

export function exportToCSV(filename, headers, rows) {
  const escapeCell = (val) => {
    const text = String(val ?? '').replace(/"/g, '""');
    return `"${text}"`;
  };
  const csvLines = [
    headers.map(escapeCell).join(';'),
    ...rows.map((row) => row.map(escapeCell).join(';')),
  ];
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function buildSyncedAgendaItems(user, { schedules, events, roles, pastorals, includePastoralSchedules = true }) {
  const roleMap = Object.fromEntries(roles.map((r) => [r.id, r.name]));
  const pastoralMap = Object.fromEntries(pastorals.map((p) => [p.id, p]));
  const slotIndex = buildUserTimeSlotIndex(schedules);
  const memberPastoralIds = new Set(getMemberPastoralIds(user, pastorals));
  const coordOrAdmin = isAnyCoordinator(user);
  const items = [];

  const isFam = isFamilyAccount(user);
  const myAccountMembers = getAccountMembers(user);

  const isCoordRoleId = (roleId) => {
    if (!roleId) return false;
    if (roleId === 'role_cor_coord' || roleId === 'role_aco_coord') return true;
    return String(roleMap[roleId] || '').toLowerCase().includes('coordenador');
  };

  const memberOrderIndex = new Map(myAccountMembers.map((m, idx) => [m.id, idx]));
  const personalGroupsByKey = new Map();

  schedules.forEach((sch) => {
    const myAssignments = (sch.assignments || []).filter((a) => a.userId === user.id);

    if (myAssignments.length > 0) {
      const groupKey = `${sch.date}|${sch.time}|${String(sch.location || '').trim().toLowerCase()}`;
      let group = personalGroupsByKey.get(groupKey);
      if (!group) {
        group = {
          id: `sync_pers_${groupKey}`,
          sourceId: sch.id,
          sourceType: 'schedule',
          isPersonalSchedule: true,
          isPastoralMass: false,
          isFamilyGrouped: isFam,
          date: sch.date,
          time: sch.time,
          title: `${sch.celebrationType} • ${sch.location}`,
          shortTag: '',
          location: sch.location,
          pastoral: pastoralMap[sch.pastoralId],
          pastoralId: sch.pastoralId,
          pastoralIds: [],
          pastoralLabels: '',
          eventType: isFam ? 'ESCALA DA FAMÍLIA' : 'SUA ESCALA',
          description: sch.notes || '',
          hasSubRequest: false,
          hasConflict: false,
          assignmentEntries: [],
          familyEntries: [],
        };
        personalGroupsByKey.set(groupKey, group);
        items.push(group);
      }

      myAssignments.forEach((asg) => {
        const pastoral = pastoralMap[asg.pastoralId] || pastoralMap[sch.pastoralId];
        const roleName = roleMap[asg.roleId] || 'Função';
        const assignedMember = myAccountMembers.find((m) => m.id === asg.memberId) || myAccountMembers[0];
        const memberId = assignedMember?.id || asg.memberId || user.id;
        const memberName = assignedMember?.name || user.name;
        const personKey = asg.memberId || asg.userId;
        const conflict = hasTimeConflict(slotIndex, personKey, sch.date, sch.time);

        group.assignmentEntries.push({
          scheduleId: sch.id,
          assignmentId: asg.id,
          memberId,
          memberName,
          pastoral,
          pastoralId: pastoral?.id || sch.pastoralId,
          roleName,
          isCoordShift: isCoordRoleId(asg.roleId),
          hasSubRequest: Boolean(asg.substitutionRequested),
          substitutionReason: asg.substitutionReason || '',
          substitutionAccepted: Boolean(asg.substitutionAccepted),
          substitutedFromName: asg.substitutedFromName || '',
          hasConflict: conflict,
        });
        if (asg.substitutionRequested) group.hasSubRequest = true;
        if (conflict) group.hasConflict = true;
      });

      group.assignmentEntries.sort(
        (a, b) =>
          (memberOrderIndex.get(a.memberId) ?? 99) - (memberOrderIndex.get(b.memberId) ?? 99) ||
          String(a.pastoral?.shortName || '').localeCompare(String(b.pastoral?.shortName || ''), 'pt-BR') ||
          String(a.roleName || '').localeCompare(String(b.roleName || ''), 'pt-BR'),
      );
      group.familyEntries = group.assignmentEntries;

      const uniqueFirstNames = Array.from(new Set(group.assignmentEntries.map((e) => getFirstName(e.memberName))));
      const uniquePastoralIds = Array.from(new Set(group.assignmentEntries.map((e) => e.pastoralId).filter(Boolean)));
      group.assignedMemberId = group.assignmentEntries[0]?.memberId || user.id;
      group.assignedMemberName = isFam ? uniqueFirstNames.join(' & ') : group.assignmentEntries[0]?.memberName || user.name;
      group.roleNames = group.assignmentEntries.map((e) => e.roleName).join(' / ');
      group.shortTag = isFam
        ? `★ ${sch.time} ${uniqueFirstNames.join(' & ')}`
        : `★ ${sch.time} ${group.roleNames}`;
      group.pastoral = group.assignmentEntries[0]?.pastoral || group.pastoral;
      group.pastoralIds = uniquePastoralIds;
      group.pastoralLabels = Array.from(
        new Set(group.assignmentEntries.map((e) => e.pastoral?.shortName).filter(Boolean)),
      ).join(' / ');
      if (!isFam && group.assignmentEntries.length === 1) {
        group.eventType = `VOCÊ ESTÁ ESCALADO • ${group.assignmentEntries[0].roleName}`;
      } else if (!isFam) {
        group.eventType = `SUA ESCALA (${group.assignmentEntries.length} FUNÇÕES)`;
      }
    } else if (includePastoralSchedules) {
      // Exibe missas em que a(s) pastoral(is) do usuário participa(m), diferenciando do compromisso pessoal
      const matchingPastoralIds = Array.from(
        new Set(
          (sch.assignments || [])
            .filter((a) => coordOrAdmin || !isCoordRoleId(a.roleId))
            .map((a) => a.pastoralId || sch.pastoralId)
            .filter((pid) => isGeneralAdmin(user) || memberPastoralIds.has(pid)),
        ),
      );

      if (matchingPastoralIds.length > 0) {
        const mainPastoral = pastoralMap[matchingPastoralIds[0]] || pastoralMap[sch.pastoralId];
        const labels = matchingPastoralIds
          .map((pid) => pastoralMap[pid]?.shortName)
          .filter(Boolean)
          .join(' / ');
        items.push({
          id: `sync_pastoral_${sch.id}`,
          sourceId: sch.id,
          sourceType: 'schedule',
          isPersonalSchedule: false,
          isPastoralMass: true,
          date: sch.date,
          time: sch.time,
          title: `${sch.celebrationType} • ${sch.location}`,
          shortTag: `${sch.time} ${sch.location}${labels ? ` (${labels})` : ''}`,
          roleNames: '',
          location: sch.location,
          pastoral: mainPastoral,
          pastoralId: mainPastoral?.id || sch.pastoralId,
          pastoralIds: matchingPastoralIds,
          pastoralLabels: labels,
          eventType: 'Missa da Pastoral',
          description: sch.notes || '',
          hasSubRequest: false,
          hasConflict: false,
        });
      }
    }
  });

  events.forEach((evt) => {
    const visibleToUser =
      isGeneralAdmin(user) ||
      evt.pastoralId === 'all' ||
      memberPastoralIds.has(evt.pastoralId);
    if (!visibleToUser) return;

    const pastoral = evt.pastoralId === 'all' ? null : pastoralMap[evt.pastoralId];
    items.push({
      id: evt.id,
      sourceId: evt.id,
      sourceType: 'event',
      isPersonalSchedule: false,
      date: evt.date,
      time: evt.time,
      title: evt.title,
      shortTag: `${evt.time} - ${evt.title}`,
      roleNames: '',
      location: evt.location,
      pastoral,
      pastoralId: evt.pastoralId,
      eventType: evt.type,
      description: evt.description || '',
      canEdit: isGeneralAdmin(user) || canManagePastoral(user, evt.pastoralId),
      rawEvent: evt,
    });
  });

  return items.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
}
