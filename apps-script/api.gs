/**
 * SM Planner — API Route Handlers
 * File: api.gs
 * 
 * Implements the business logic for all API actions.
 * Routes are dispatched from planner.gs (doGet/doPost).
 */

// ─── Auth Handlers ────────────────────────────────────────────────────────────

function handleAuthLogin(body) {
  validateRequired(body, ['username', 'password']);
  return authLogin(body.username, body.password);
}

function handleAuthLogout(body) {
  return authLogout(body.token);
}

function handleAuthChangePassword(body) {
  validateRequired(body, ['token', 'currentPassword', 'newPassword']);
  return authChangePassword(body.token, body.currentPassword, body.newPassword);
}

// ─── Planner Handlers ─────────────────────────────────────────────────────────

function handleListPlanners(params) {
  const session = requireAuth(params.token);
  let planners = dbReadAll('PLANNERS');
  
  // Draft Privacy Rule:
  // When a planner is a 'draft' it stays only with the creator/initiator; no one else can see it until it is submitted.
  planners = planners.filter(p => p.state !== 'DRAFT' || p.created_by === session.user_id);

  // Populate weeks array for each planner from AGENDAS table if empty or string
  const allAgendas = dbReadAll('AGENDAS');
  planners.forEach(p => {
    const plannerAgendas = allAgendas.filter(a => a.planner_id === p.planner_id);
    if (plannerAgendas.length > 0) {
      p.weeks = JSON.stringify(plannerAgendas);
    }
  });

  // Sort chronologically descending (latest updated or year/month first)
  planners.sort((a, b) => {
    if (b.year !== a.year) return Number(b.year) - Number(a.year);
    if (b.month !== a.month) return Number(b.month) - Number(a.month);
    return (b.updated_date || '').localeCompare(a.updated_date || '');
  });
  
  return { ok: true, data: planners };
}

function handleGetPlanner(params) {
  const session = requireAuth(params.token);
  const planner = dbFindOne('PLANNERS', 'planner_id', params.planner_id);
  if (!planner) throw new Error('Planner not found');

  // Enforce draft privacy rule on single fetch
  if (planner.state === 'DRAFT' && planner.created_by !== session.user_id) {
    throw new Error('This draft planner is private to its creator until submitted.');
  }

  // Attach full agendas from AGENDAS table
  let agendas = dbFind('AGENDAS', a => a.planner_id === params.planner_id);
  
  // If planner has sacrament_administration, enrich agendas
  let sacMap = null;
  if (planner.sacrament_administration) {
    try {
      sacMap = typeof planner.sacrament_administration === 'string' ? JSON.parse(planner.sacrament_administration) : planner.sacrament_administration;
    } catch(e) {}
  }

  if (agendas.length > 0) {
    agendas.forEach((a, idx) => {
      const rawA = a.sacrament_duties || a.sacrament;
      const hasData = rawA && rawA !== '{}' && rawA !== '{"preparing":[],"blessing":[],"passing":[]}';
      if (!hasData && sacMap && typeof sacMap === 'object') {
        const found = sacMap[a.week_id] || sacMap['week_' + (idx + 1)] || sacMap[a.date] || (Array.isArray(sacMap) ? sacMap[idx] : null);
        if (found) {
          a.sacrament_duties = typeof found === 'object' ? JSON.stringify(found) : String(found);
          a.sacrament = typeof found === 'object' ? found : (function() { try { return JSON.parse(a.sacrament_duties); } catch(e) { return {}; } })();
        }
      }
    });
    planner.weeks = JSON.stringify(agendas);
  }

  return { ok: true, data: planner };
}

function handleCreatePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_CREATE');
  validateRequired(body, ['month', 'year', 'unit_name']);
  
  const m = sanitizeNumber(body.month);
  const y = sanitizeNumber(body.year);

  // Check for duplicate
  const existing = dbFind('PLANNERS', p =>
    Number(p.month) === m && Number(p.year) === y
  );
  if (existing.length > 0) throw new Error(`A planner for ${m}/${y} already exists.`);
  
  const plannerId = generateId('PLN');
  const conducting = sanitizeString(body.conducting_officer || session.name || '');
  const unit = sanitizeString(body.unit_name);

  // Auto-calculate all Sundays in the selected month & year (4 or 5 Sundays)
  const initialAgendas = [];
  const daysInMonth = new Date(y, m, 0).getDate();
  let weekNum = 1;

  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(y, m - 1, day);
    if (d.getDay() === 0) { // 0 = Sunday
      const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const isFirstWeek = (weekNum === 1);
      const agenda = {
        agenda_id: generateId('AGN'),
        planner_id: plannerId,
        week_id: 'week_' + weekNum,
        ward_branch: unit,
        stake_district: '',
        date: dateStr,
        type_of_meeting: isFirstWeek ? 'FAST_SUNDAY' : 'SACRAMENT',
        other_meeting_specify: '',
        presiding: 'Bishop',
        presiding_position: '',
        conducting: conducting,
        conducting_position: '',
        music_director: '',
        choir_director: '',
        organist: '',
        start_time: '10:00',
        venue_override: '',
        meeting_time_override: '',
        is_canceled: false,
        cancel_reason: '',
        prelude_music: '',
        greetings_welcome: '',
        acknowledgements: '',
        ward_branch_business: '',
        stake_district_business: '',
        naming_blessing: '',
        confirmation_bestowal: '',
        opening_hymn: '',
        opening_hymn_number: '',
        opening_prayer: '',
        opening_prayer_gender: '',
        opening_prayer_prefix: '',
        sacrament_hymn: '',
        sacrament_hymn_number: '',
        special_music: '',
        speakers: JSON.stringify(isFirstWeek ? [] : [
          { name: '', gender: 'M', topic: '', scripture_ref: '', talk_link: '' },
          { name: '', gender: 'F', topic: '', scripture_ref: '', talk_link: '' },
          { name: '', gender: 'M', topic: '', scripture_ref: '', talk_link: '' },
        ]),
        sacrament_duties: JSON.stringify({ preparing: [], blessing: [], passing: [] }),
        closing_hymn: '',
        closing_hymn_number: '',
        closing_prayer: '',
        closing_prayer_gender: '',
        closing_prayer_prefix: '',
        postlude_music: '',
        announcements: '',
        releases: '',
        calls: '',
        baptized_children: '',
        aaronic_ordinations: '',
        aaronic_advancements: '',
        achievements: '',
        babies: '',
        confirmations: '',
        fellowships: '',
        week_notes: '',
        state: 'DRAFT',
        archive_method: '',
        archive_date: '',
        created_by: session.user_id,
        created_date: now(),
        updated_date: now(),
      };

      initialAgendas.push(agenda);
      dbInsert('AGENDAS', agenda);
      weekNum++;
    }
  }

  const planner = {
    planner_id: plannerId,
    month: m,
    year: y,
    state: 'DRAFT',
    conducting_officer: conducting,
    weeks: JSON.stringify(initialAgendas),
    unit_name: unit,
    created_by: session.user_id,
    created_date: now(),
    updated_date: now(),
    music_status: 'PENDING',
    archive_method: '',
    archive_date: '',
  };
  
  dbInsert('PLANNERS', planner);
  auditLog(session.user_id, 'CREATE', 'PLANNERS', planner.planner_id, null, planner, 'OK');
  return { ok: true, data: planner };
}

function handleUpdatePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_EDIT');
  validateRequired(body, ['planner_id']);
  
  const old = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!old) throw new Error('Planner not found');

  if (old.state === 'DRAFT' && session.role !== 'ADMIN' && session.role !== 'BISHOPRIC' && old.created_by !== session.user_id) {
    throw new Error('Cannot edit another user\'s draft planner');
  }
  
  const updates = {
    conducting_officer: sanitizeString(body.conducting_officer !== undefined ? body.conducting_officer : old.conducting_officer),
    unit_name: sanitizeString(body.unit_name !== undefined ? body.unit_name : old.unit_name),
    music_status: sanitizeString(body.music_status !== undefined ? body.music_status : old.music_status),
    weeks: body.weeks ? (typeof body.weeks === 'string' ? body.weeks : JSON.stringify(body.weeks)) : old.weeks,
    updated_date: now(),
  };
  
  const result = dbUpdate('PLANNERS', 'planner_id', body.planner_id, updates);
  auditLog(session.user_id, 'UPDATE', 'PLANNERS', body.planner_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleSubmitPlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_SUBMIT');
  validateRequired(body, ['planner_id']);
  
  const planner = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!planner) throw new Error('Planner not found');
  if (planner.state !== 'DRAFT') throw new Error('Only DRAFT planners can be submitted');
  
  // Create approval request
  const request = {
    request_id: generateId('APR'),
    planner_id: body.planner_id,
    status: 'PENDING',
    requested_by: session.user_id,
    created_date: now(),
    decided_by: '',
    decided_date: '',
    comment: '',
  };
  
  dbInsert('PLANNER_APPROVAL_REQUESTS', request);
  dbUpdate('PLANNERS', 'planner_id', body.planner_id, { state: 'SUBMITTED', updated_date: now() });
  
  // Notify bishopric/admin
  notifyRoles(['ADMIN', 'BISHOPRIC'], 'APPROVAL_NEEDED',
    'Planner Submitted for Approval',
    `A planner for ${planner.month}/${planner.year} has been submitted by ${session.name} and requires your approval.`,
    { planner_id: body.planner_id, request_id: request.request_id });

  // In-App Alert for Ward Music Coordinator
  notifyRoles(['MUSIC'], 'MUSIC_INPUT_REQUEST',
    'Music Input Needed: Monthly Plan Submitted',
    `A new plan for ${planner.month}/${planner.year} has been submitted. Please input music details.`,
    { planner_id: body.planner_id, type: 'MUSIC_INPUT_REQUEST' });
  
  auditLog(session.user_id, 'SUBMIT', 'PLANNERS', body.planner_id, { state: 'DRAFT' }, { state: 'SUBMITTED' }, 'OK');
  return { ok: true, data: request };
}

function handleArchivePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_ARCHIVE');
  validateRequired(body, ['planner_id']);
  
  const old = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!old) throw new Error('Planner not found');

  const result = dbUpdate('PLANNERS', 'planner_id', body.planner_id, {
    state: 'ARCHIVED',
    archive_method: 'manual',
    archive_date: now(),
    updated_date: now(),
  });
  
  auditLog(session.user_id, 'ARCHIVE', 'PLANNERS', body.planner_id, old, result.updated, 'OK');
  return { ok: true };
}

function handleRestorePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_ARCHIVE');
  validateRequired(body, ['planner_id']);

  if (session.role !== 'ADMIN') throw new Error('Only ADMIN can restore archived planners');
  
  const old = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!old) throw new Error('Planner not found');

  const result = dbUpdate('PLANNERS', 'planner_id', body.planner_id, {
    state: 'SUBMITTED',
    archive_method: '',
    archive_date: '',
    updated_date: now(),
  });

  auditLog(session.user_id, 'RESTORE', 'PLANNERS', body.planner_id, old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleDeletePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_DELETE');
  validateRequired(body, ['planner_id']);

  if (session.role !== 'ADMIN') throw new Error('Only ADMIN (Bishop) can permanently delete planners');

  const old = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!old) throw new Error('Planner not found');

  // Cascade delete associated records across tables
  dbDelete('PLANNERS', 'planner_id', body.planner_id);

  const agendas = dbFind('AGENDAS', a => a.planner_id === body.planner_id);
  agendas.forEach(a => { try { dbDelete('AGENDAS', 'agenda_id', a.agenda_id); } catch(e) {} });

  const assignments = dbFind('ASSIGNMENTS', a => a.planner_id === body.planner_id);
  assignments.forEach(a => { try { dbDelete('ASSIGNMENTS', 'assignment_id', a.assignment_id); } catch(e) {} });

  const checklists = dbFind('CHECKLISTS', c => c.planner_id === body.planner_id);
  checklists.forEach(c => { try { dbDelete('CHECKLISTS', 'checklist_id', c.checklist_id); } catch(e) {} });

  const bulletins = dbFind('BULLETINS', b => b.planner_id === body.planner_id);
  bulletins.forEach(b => { try { dbDelete('BULLETINS', 'bulletin_id', b.bulletin_id); } catch(e) {} });

  auditLog(session.user_id, 'DELETE', 'PLANNERS', body.planner_id, old, null, 'OK');
  return { ok: true };
}

function handleRequestEditAccess(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['planner_id', 'reason']);

  const planner = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!planner) throw new Error('Planner not found');

  const request = {
    request_id: generateId('EAR'),
    planner_id: body.planner_id,
    status: 'PENDING',
    requested_by: session.user_id,
    created_date: now(),
    decided_by: '',
    decided_date: '',
    comment: sanitizeString(body.reason),
  };

  dbInsert('PLANNER_APPROVAL_REQUESTS', request);

  notifyRoles(['ADMIN', 'BISHOPRIC'], 'EDIT_ACCESS_REQUEST',
    'Edit Access Requested',
    `${session.name} has requested edit access for planner (${planner.month}/${planner.year}). Reason: ${body.reason}`,
    { planner_id: body.planner_id, request_id: request.request_id });

  auditLog(session.user_id, 'REQUEST_EDIT_ACCESS', 'PLANNER_APPROVAL_REQUESTS', request.request_id, null, request, 'OK');
  return { ok: true, data: request };
}

function handleSavePlannerWorkspace(body) {
  const session = requirePermission(body.token, 'PLANNER_EDIT');
  validateRequired(body, ['planner_id', 'agendas']);

  const planner = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!planner) throw new Error('Planner not found');

  // Update header settings if provided
  if (body.conducting_officer || body.unit_name || body.music_status) {
    dbUpdate('PLANNERS', 'planner_id', body.planner_id, {
      conducting_officer: sanitizeString(body.conducting_officer || planner.conducting_officer),
      unit_name: sanitizeString(body.unit_name || planner.unit_name),
      music_status: sanitizeString(body.music_status || planner.music_status),
      updated_date: now(),
    });
  }

  // Parse agendas array
  let agendaList = [];
  try {
    agendaList = typeof body.agendas === 'string' ? JSON.parse(body.agendas) : body.agendas;
  } catch(e) {
    throw new Error('Invalid agendas format');
  }

  const existingPlannerAgendas = dbFind('AGENDAS', a => a.planner_id === body.planner_id);
  const savedAgendas = [];
  const savedAgendaIds = new Set();

  agendaList.forEach((agData, idx) => {
    // Multi-strategy matching: 1. agenda_id (if not temp), 2. week_id, 3. date
    let existing = null;
    if (agData.agenda_id && !String(agData.agenda_id).startsWith('temp_')) {
      existing = existingPlannerAgendas.find(a => a.agenda_id === agData.agenda_id) || dbFindOne('AGENDAS', 'agenda_id', agData.agenda_id);
    }
    if (!existing && agData.week_id) {
      existing = existingPlannerAgendas.find(a => a.week_id === agData.week_id);
    }
    if (!existing && agData.date) {
      const sanitizedD = sanitizeDate(agData.date);
      existing = existingPlannerAgendas.find(a => a.date === sanitizedD);
    }

    const agendaPayload = {
      planner_id: body.planner_id,
      week_id: sanitizeString(agData.week_id || (existing ? existing.week_id : `week_${idx + 1}`)),
      ward_branch: sanitizeString(agData.ward_branch || planner.unit_name || ''),
      stake_district: sanitizeString(agData.stake_district || ''),
      date: sanitizeDate(agData.date),
      type_of_meeting: sanitizeString(agData.type_of_meeting || 'SACRAMENT'),
      other_meeting_specify: sanitizeString(agData.other_meeting_specify || ''),
      presiding: sanitizeString(agData.presiding || 'Bishop'),
      presiding_position: sanitizeString(agData.presiding_position || ''),
      conducting: sanitizeString(agData.conducting || planner.conducting_officer || ''),
      conducting_position: sanitizeString(agData.conducting_position || ''),
      music_director: sanitizeString(agData.music_director || ''),
      choir_director: sanitizeString(agData.choir_director || ''),
      organist: sanitizeString(agData.organist || ''),
      start_time: sanitizeString(agData.start_time || '10:00'),
      venue_override: sanitizeString(agData.venue_override || ''),
      meeting_time_override: sanitizeString(agData.meeting_time_override || ''),
      is_canceled: Boolean(agData.is_canceled),
      cancel_reason: sanitizeString(agData.cancel_reason || ''),
      prelude_music: sanitizeString(agData.prelude_music || ''),
      greetings_welcome: sanitizeString(agData.greetings_welcome || ''),
      acknowledgements: sanitizeString(agData.acknowledgements || ''),
      ward_branch_business: sanitizeString(agData.ward_branch_business || ''),
      stake_district_business: sanitizeString(agData.stake_district_business || ''),
      naming_blessing: sanitizeString(agData.naming_blessing || ''),
      confirmation_bestowal: sanitizeString(agData.confirmation_bestowal || ''),
      opening_hymn: sanitizeString(agData.opening_hymn || ''),
      opening_hymn_number: sanitizeString(agData.opening_hymn_number || ''),
      opening_prayer: sanitizeString(agData.opening_prayer || ''),
      opening_prayer_gender: sanitizeString(agData.opening_prayer_gender || ''),
      opening_prayer_prefix: sanitizeString(agData.opening_prayer_prefix || ''),
      sacrament_hymn: sanitizeString(agData.sacrament_hymn || ''),
      sacrament_hymn_number: sanitizeString(agData.sacrament_hymn_number || ''),
      special_music: sanitizeString(agData.special_music || ''),
      speakers: typeof agData.speakers === 'object' ? JSON.stringify(agData.speakers) : sanitizeString(agData.speakers || '[]'),
      sacrament_duties: typeof (agData.sacrament_duties || agData.sacrament) === 'object' ? JSON.stringify(agData.sacrament_duties || agData.sacrament) : sanitizeString(agData.sacrament_duties || agData.sacrament || '{}'),
      sacrament: typeof (agData.sacrament_duties || agData.sacrament) === 'object' ? (agData.sacrament_duties || agData.sacrament) : (function() {
        try { return JSON.parse(agData.sacrament_duties || agData.sacrament || '{}'); } catch(e) { return {}; }
      })(),
      closing_hymn: sanitizeString(agData.closing_hymn || ''),
      closing_hymn_number: sanitizeString(agData.closing_hymn_number || ''),
      closing_prayer: sanitizeString(agData.closing_prayer || ''),
      closing_prayer_gender: sanitizeString(agData.closing_prayer_gender || ''),
      closing_prayer_prefix: sanitizeString(agData.closing_prayer_prefix || ''),
      postlude_music: sanitizeString(agData.postlude_music || ''),
      announcements: sanitizeString(agData.announcements || ''),
      releases: sanitizeString(agData.releases || ''),
      calls: sanitizeString(agData.calls || ''),
      baptized_children: sanitizeString(agData.baptized_children || ''),
      aaronic_ordinations: sanitizeString(agData.aaronic_ordinations || ''),
      aaronic_advancements: sanitizeString(agData.aaronic_advancements || ''),
      achievements: sanitizeString(agData.achievements || ''),
      babies: sanitizeString(agData.babies || ''),
      confirmations: sanitizeString(agData.confirmations || ''),
      fellowships: sanitizeString(agData.fellowships || ''),
      week_notes: sanitizeString(agData.week_notes || ''),
      state: sanitizeString(agData.state || (existing ? existing.state : 'DRAFT')),
      archive_method: sanitizeString(agData.archive_method || (existing ? existing.archive_method : '')),
      archive_date: sanitizeString(agData.archive_date || (existing ? existing.archive_date : '')),
      updated_date: now(),
    };

    if (existing) {
      agendaPayload.agenda_id = existing.agenda_id;
      agendaPayload.created_by = existing.created_by || session.user_id;
      agendaPayload.created_date = existing.created_date || now();
      dbUpdate('AGENDAS', 'agenda_id', existing.agenda_id, agendaPayload);
      savedAgendas.push(agendaPayload);
      savedAgendaIds.add(existing.agenda_id);
    } else {
      agendaPayload.agenda_id = generateId('AGN');
      agendaPayload.created_by = session.user_id;
      agendaPayload.created_date = now();
      dbInsert('AGENDAS', agendaPayload);
      savedAgendas.push(agendaPayload);
      savedAgendaIds.add(agendaPayload.agenda_id);
    }

    // Sync Speaker & Prayer assignments
    syncAgendaAssignments(agendaPayload);
  });

  // Prune any deleted agendas for this planner if week was removed
  existingPlannerAgendas.forEach(oldAg => {
    if (!savedAgendaIds.has(oldAg.agenda_id)) {
      try { dbDelete('AGENDAS', 'agenda_id', oldAg.agenda_id); } catch(e) {}
    }
  });

  // Aggregate sacrament administration across all weeks for the dedicated PLANNERS.sacrament_administration column
  const sacramentAdminMap = {};
  savedAgendas.forEach(ag => {
    const raw = ag.sacrament_duties || ag.sacrament;
    try {
      sacramentAdminMap[ag.week_id] = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch(e) {
      sacramentAdminMap[ag.week_id] = raw;
    }
  });

  // Always update PLANNERS.weeks, PLANNERS.sacrament_administration and purge cache
  dbUpdate('PLANNERS', 'planner_id', body.planner_id, {
    weeks: JSON.stringify(savedAgendas),
    sacrament_administration: JSON.stringify(sacramentAdminMap),
    updated_date: now(),
  });

  invalidateSheetCache('AGENDAS');
  invalidateSheetCache('PLANNERS');
  invalidateSheetCache('ASSIGNMENTS');

  auditLog(session.user_id, 'SAVE_WORKSPACE', 'PLANNERS', body.planner_id, null, { weeks_count: savedAgendas.length }, 'OK');
  return { ok: true, data: { agendas: savedAgendas } };
}

// ─── Approval Handlers ────────────────────────────────────────────────────────

function handleListApprovals(params) {
  const session = requireAuth(params.token);
  const requests = dbReadAll('PLANNER_APPROVAL_REQUESTS');
  return { ok: true, data: requests };
}

function handleApprovePlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_APPROVE');
  validateRequired(body, ['request_id']);
  
  const request = dbFindOne('PLANNER_APPROVAL_REQUESTS', 'request_id', body.request_id);
  if (!request) throw new Error('Approval request not found');
  if (request.status !== 'PENDING') throw new Error('Request is not pending');
  
  dbUpdate('PLANNER_APPROVAL_REQUESTS', 'request_id', body.request_id, {
    status: 'APPROVED',
    decided_by: session.user_id,
    decided_date: now(),
    comment: sanitizeString(body.comment),
  });
  
  dbUpdate('PLANNERS', 'planner_id', request.planner_id, {
    state: 'APPROVED',
    updated_date: now(),
  });
  
  // Notify requester
  const requester = dbFindOne('USERS', 'user_id', request.requested_by);
  if (requester) {
    createNotification(requester.user_id, 'APPROVED',
      'Planner Approved',
      `Your planner has been approved by ${session.name}.${body.comment ? ' Comment: ' + body.comment : ''}`,
      { planner_id: request.planner_id });
  }
  
  auditLog(session.user_id, 'APPROVE', 'PLANNER_APPROVAL_REQUESTS', body.request_id,
    { status: 'PENDING' }, { status: 'APPROVED' }, 'OK');
  return { ok: true };
}

function handleRejectPlanner(body) {
  const session = requirePermission(body.token, 'PLANNER_APPROVE');
  validateRequired(body, ['request_id', 'comment']);
  
  const request = dbFindOne('PLANNER_APPROVAL_REQUESTS', 'request_id', body.request_id);
  if (!request) throw new Error('Request not found');
  
  dbUpdate('PLANNER_APPROVAL_REQUESTS', 'request_id', body.request_id, {
    status: 'REJECTED',
    decided_by: session.user_id,
    decided_date: now(),
    comment: sanitizeString(body.comment),
  });
  
  dbUpdate('PLANNERS', 'planner_id', request.planner_id, {
    state: 'DRAFT',
    updated_date: now(),
  });
  
  auditLog(session.user_id, 'REJECT', 'PLANNER_APPROVAL_REQUESTS', body.request_id,
    { status: 'PENDING' }, { status: 'REJECTED' }, 'OK');
  return { ok: true };
}

// ─── Agenda Handlers ─────────────────────────────────────────────────────────

function handleListAgendas(params) {
  const session = requireAuth(params.token);
  let agendas = dbReadAll('AGENDAS');
  if (params.planner_id) {
    agendas = agendas.filter(a => a.planner_id === params.planner_id);
    
    // Enrich from PLANNERS row if sacrament_administration is present
    const planner = dbFindOne('PLANNERS', 'planner_id', params.planner_id);
    if (planner && planner.sacrament_administration) {
      let sacMap = null;
      try {
        sacMap = typeof planner.sacrament_administration === 'string' ? JSON.parse(planner.sacrament_administration) : planner.sacrament_administration;
      } catch(e) {}

      if (sacMap && typeof sacMap === 'object') {
        agendas.forEach((a, idx) => {
          const rawA = a.sacrament_duties || a.sacrament;
          const hasData = rawA && rawA !== '{}' && rawA !== '{"preparing":[],"blessing":[],"passing":[]}';
          if (!hasData) {
            const foundDuties = sacMap[a.week_id] || sacMap['week_' + (idx + 1)] || sacMap[a.date] || (Array.isArray(sacMap) ? sacMap[idx] : null);
            if (foundDuties) {
              const strDuties = typeof foundDuties === 'object' ? JSON.stringify(foundDuties) : String(foundDuties);
              a.sacrament_duties = strDuties;
              a.sacrament = typeof foundDuties === 'object' ? foundDuties : (function() { try { return JSON.parse(strDuties); } catch(e) { return {}; } })();
            }
          }
        });
      }
    }
  }
  return { ok: true, data: agendas };
}

function handleGetAgenda(params) {
  const session = requireAuth(params.token);
  const agenda = dbFindOne('AGENDAS', 'agenda_id', params.agenda_id);
  if (!agenda) throw new Error('Agenda not found');
  return { ok: true, data: agenda };
}

function handleCreateAgenda(body) {
  const session = requirePermission(body.token, 'AGENDA_CREATE');
  validateRequired(body, ['date']);
  
  const formattedDate = sanitizeDate(body.date);
  
  // Duplicate Guardrail: Check if an agenda for this date (and ward) already exists
  const existingList = dbFind('AGENDAS', a => a.date === formattedDate && (!body.ward_branch || a.ward_branch === body.ward_branch));
  if (existingList.length > 0) {
    const existing = existingList[0];
    if (body.upsert) {
      body.agenda_id = existing.agenda_id;
      return handleUpdateAgenda(body);
    }
    if (!body.force) {
      return {
        ok: false,
        duplicate: true,
        existing_agenda_id: existing.agenda_id,
        created_by_same_user: existing.created_by === session.user_id,
        error: `An agenda already exists for ${formattedDate} (${existing.ward_branch || 'Sacrament Meeting'}).`
      };
    }
  }

  const agenda = {
    agenda_id: generateId('AGN'),
    planner_id: sanitizeString(body.planner_id),
    week_id: sanitizeString(body.week_id),
    created_by: session.user_id,
    created_date: now(),
    updated_date: now(),
    state: sanitizeString(body.state || 'DRAFT'),
    ward_branch: sanitizeString(body.ward_branch),
    stake_district: sanitizeString(body.stake_district),
    date: formattedDate,
    type_of_meeting: sanitizeString(body.type_of_meeting || 'SACRAMENT'),
    other_meeting_specify: sanitizeString(body.other_meeting_specify),
    presiding: sanitizeString(body.presiding),
    presiding_position: sanitizeString(body.presiding_position),
    conducting: sanitizeString(body.conducting),
    conducting_position: sanitizeString(body.conducting_position),
    music_director: sanitizeString(body.music_director),
    choir_director: sanitizeString(body.choir_director),
    organist: sanitizeString(body.organist),
    start_time: sanitizeString(body.start_time || '10:00'),
    venue_override: sanitizeString(body.venue_override),
    meeting_time_override: sanitizeString(body.meeting_time_override),
    is_canceled: Boolean(body.is_canceled),
    cancel_reason: sanitizeString(body.cancel_reason),
    prelude_music: sanitizeString(body.prelude_music),
    greetings_welcome: sanitizeString(body.greetings_welcome),
    acknowledgements: sanitizeString(body.acknowledgements),
    ward_branch_business: sanitizeString(body.ward_branch_business),
    stake_district_business: sanitizeString(body.stake_district_business),
    naming_blessing: sanitizeString(body.naming_blessing),
    confirmation_bestowal: sanitizeString(body.confirmation_bestowal),
    opening_hymn: sanitizeString(body.opening_hymn),
    opening_hymn_number: sanitizeString(body.opening_hymn_number),
    opening_prayer: sanitizeString(body.opening_prayer),
    opening_prayer_gender: sanitizeString(body.opening_prayer_gender),
    opening_prayer_prefix: sanitizeString(body.opening_prayer_prefix),
    sacrament_hymn: sanitizeString(body.sacrament_hymn),
    sacrament_hymn_number: sanitizeString(body.sacrament_hymn_number),
    special_music: sanitizeString(body.special_music),
    speakers: typeof body.speakers === 'object' ? JSON.stringify(body.speakers) : sanitizeString(body.speakers),
    sacrament_duties: typeof body.sacrament_duties === 'object' ? JSON.stringify(body.sacrament_duties) : sanitizeString(body.sacrament_duties),
    closing_hymn: sanitizeString(body.closing_hymn),
    closing_hymn_number: sanitizeString(body.closing_hymn_number),
    closing_prayer: sanitizeString(body.closing_prayer),
    closing_prayer_gender: sanitizeString(body.closing_prayer_gender),
    closing_prayer_prefix: sanitizeString(body.closing_prayer_prefix),
    postlude_music: sanitizeString(body.postlude_music),
    announcements: sanitizeString(body.announcements),
    releases: sanitizeString(body.releases),
    calls: sanitizeString(body.calls),
    baptized_children: sanitizeString(body.baptized_children),
    aaronic_ordinations: sanitizeString(body.aaronic_ordinations),
    aaronic_advancements: sanitizeString(body.aaronic_advancements),
    achievements: sanitizeString(body.achievements),
    babies: sanitizeString(body.babies),
    confirmations: sanitizeString(body.confirmations),
    fellowships: sanitizeString(body.fellowships),
    week_notes: sanitizeString(body.week_notes),
    archive_method: '',
    archive_date: '',
  };
  
  dbInsert('AGENDAS', agenda);

  // Sync prayer & speaker assignments
  syncAgendaAssignments(agenda);

  auditLog(session.user_id, 'CREATE', 'AGENDAS', agenda.agenda_id, null, agenda, 'OK');
  return { ok: true, data: agenda };
}

function handleUpdateAgenda(body) {
  const session = requirePermission(body.token, 'AGENDA_EDIT');
  validateRequired(body, ['agenda_id']);
  
  const old = dbFindOne('AGENDAS', 'agenda_id', body.agenda_id);
  if (!old) throw new Error('Agenda not found');
  
  const updates = Object.fromEntries(
    Object.entries(body)
      .filter(([k]) => !['token', 'action', 'upsert', 'force'].includes(k))
      .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : sanitizeString(String(v))])
  );
  updates.updated_date = now();
  
  const result = dbUpdate('AGENDAS', 'agenda_id', body.agenda_id, updates);
  
  // Sync prayer & speaker assignments
  syncAgendaAssignments(result.updated);

  auditLog(session.user_id, 'UPDATE', 'AGENDAS', body.agenda_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function syncAgendaAssignments(agenda) {
  if (!agenda || !agenda.date) return;
  try {
    // Sync Speakers
    let spList = [];
    if (agenda.speakers) {
      if (typeof agenda.speakers === 'string') {
        try { spList = JSON.parse(agenda.speakers); } catch(e) {}
      } else if (Array.isArray(agenda.speakers)) {
        spList = agenda.speakers;
      }
    }
    if (Array.isArray(spList)) {
      spList.forEach(sp => {
        if (sp && sp.name && sp.name.trim()) {
          updateMemberAssignmentStats(sp.name, 'SPEAKER', agenda.date);
        }
      });
    }

    // Sync Prayers
    if (agenda.opening_prayer) {
      updateMemberAssignmentStats(agenda.opening_prayer, 'OPENING_PRAYER', agenda.date);
    }
    if (agenda.closing_prayer) {
      updateMemberAssignmentStats(agenda.closing_prayer, 'CLOSING_PRAYER', agenda.date);
    }
  } catch(e) {
    Logger.log('Assignment sync note: ' + e.message);
  }
}

function handleDeleteAgenda(body) {
  const session = requirePermission(body.token, 'AGENDA_EDIT');
  validateRequired(body, ['agenda_id']);
  
  const old = dbDelete('AGENDAS', 'agenda_id', body.agenda_id);
  auditLog(session.user_id, 'DELETE', 'AGENDAS', body.agenda_id, old, null, 'OK');
  return { ok: true };
}

// ─── Assignment Handlers ──────────────────────────────────────────────────────

function handleListAssignments(params) {
  const session = requireAuth(params.token);
  let assignments = dbReadAll('ASSIGNMENTS');
  if (params.planner_id) {
    const planner = dbFindOne('PLANNERS', 'planner_id', params.planner_id);
    assignments = assignments.filter(a => {
      if (a.planner_id === params.planner_id) return true;
      if (planner && a.date) {
        const parts = String(a.date).split('-');
        if (parts.length >= 2) {
          const yr = Number(parts[0]);
          const mo = Number(parts[1]);
          if (yr === Number(planner.year) && mo === Number(planner.month)) return true;
        }
      }
      return false;
    });
  }

  // Enrich with member directory contact details if phone/email are empty
  const members = dbReadAll('MEMBERS_LIST');
  const memberMap = {};
  members.forEach(m => {
    if (m && m.name) {
      memberMap[m.name.trim().toLowerCase()] = m;
    }
  });

  assignments = assignments.map(a => {
    const rawName = (a.person || '').replace(/^(Brother|Sister|Bro\.|Sis\.|Elder|Bishop|President)\s+/i, '').trim().toLowerCase();
    const matched = memberMap[rawName] || memberMap[(a.person || '').trim().toLowerCase()];
    return {
      ...a,
      phone: a.phone || (matched ? matched.phone : ''),
      email: a.email || (matched ? matched.email : ''),
      status: a.status || 'PENDING',
      rsvp_status: a.rsvp_status || 'PENDING',
    };
  });

  return { ok: true, data: assignments };
}

function handleCreateAssignment(body) {
  const session = requirePermission(body.token, 'ASSIGNMENT_CREATE');
  validateRequired(body, ['person', 'date', 'role']);
  
  const assignment = {
    assignment_id: generateId('ASN'),
    planner_id: sanitizeString(body.planner_id),
    week_id: sanitizeString(body.week_id),
    date: sanitizeDate(body.date),
    person: sanitizeString(body.person),
    role: sanitizeString(body.role),
    topic: sanitizeString(body.topic),
    minutes: sanitizeNumber(body.minutes, 10),
    venue: sanitizeString(body.venue),
    meeting_time: sanitizeString(body.meeting_time),
    status: sanitizeString(body.status || 'PENDING'),
    phone: sanitizeString(body.phone),
    email: sanitizeEmail(body.email),
    scripture_ref: sanitizeString(body.scripture_ref),
    talk_link: sanitizeString(body.talk_link),
    rsvp_status: sanitizeString(body.rsvp_status || 'PENDING'),
    notes: sanitizeString(body.notes),
    created_date: now(),
    updated_date: now(),
  };
  
  dbInsert('ASSIGNMENTS', assignment);
  
  // Update member's assignment stats
  updateMemberAssignmentStats(assignment.person, assignment.role, assignment.date);
  
  auditLog(session.user_id, 'CREATE', 'ASSIGNMENTS', assignment.assignment_id, null, assignment, 'OK');
  return { ok: true, data: assignment };
}

function handleUpdateAssignment(body) {
  const session = requirePermission(body.token, 'ASSIGNMENT_EDIT');
  validateRequired(body, ['assignment_id']);
  
  const updates = {
    person: sanitizeString(body.person),
    date: sanitizeDate(body.date),
    role: sanitizeString(body.role),
    topic: sanitizeString(body.topic),
    minutes: sanitizeNumber(body.minutes, 10),
    venue: sanitizeString(body.venue),
    meeting_time: sanitizeString(body.meeting_time),
    status: sanitizeString(body.status || 'PENDING'),
    phone: sanitizeString(body.phone),
    email: sanitizeEmail(body.email),
    scripture_ref: sanitizeString(body.scripture_ref),
    talk_link: sanitizeString(body.talk_link),
    rsvp_status: sanitizeString(body.rsvp_status || 'PENDING'),
    notes: sanitizeString(body.notes),
    updated_date: now(),
  };
  
  const result = dbUpdate('ASSIGNMENTS', 'assignment_id', body.assignment_id, updates);
  auditLog(session.user_id, 'UPDATE', 'ASSIGNMENTS', body.assignment_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleBatchUpdateAssignments(body) {
  const session = requirePermission(body.token, 'ASSIGNMENT_EDIT');
  validateRequired(body, ['updates']);
  
  const updatesList = Array.isArray(body.updates) ? body.updates : [];
  const results = [];
  
  updatesList.forEach(item => {
    if (!item || !item.assignment_id) return;
    const patch = { ...item, updated_date: now() };
    delete patch.assignment_id;
    delete patch.created_date;
    const res = dbUpdate('ASSIGNMENTS', 'assignment_id', item.assignment_id, patch);
    if (res && res.updated) results.push(res.updated);
  });
  
  auditLog(session.user_id, 'BATCH_UPDATE', 'ASSIGNMENTS', `${results.length} items`, null, null, 'OK');
  return { ok: true, data: results, count: results.length };
}

function handleExtractPlannerAssignments(body) {
  const session = requirePermission(body.token, 'ASSIGNMENT_CREATE');
  validateRequired(body, ['planner_id']);
  
  const plannerId = sanitizeString(body.planner_id);
  const planner = dbFindOne('PLANNERS', 'planner_id', plannerId);
  if (!planner) throw new Error('Planner not found');

  let agendas = dbFind('AGENDAS', a => a.planner_id === plannerId);
  if ((!agendas || agendas.length === 0) && planner.weeks) {
    try {
      const parsedWeeks = typeof planner.weeks === 'string' ? JSON.parse(planner.weeks) : planner.weeks;
      if (Array.isArray(parsedWeeks)) agendas = parsedWeeks;
    } catch(e) {}
  }
  
  const existingAssignments = dbFind('ASSIGNMENTS', a => a.planner_id === plannerId);
  
  const members = dbReadAll('MEMBERS_LIST');
  const memberMap = {};
  members.forEach(m => {
    if (m && m.name) {
      const raw = m.name.replace(/^(Brother|Sister|Bro\.|Sis\.|Elder|Bishop|President)\s+/i, '').trim().toLowerCase();
      memberMap[raw] = m;
      memberMap[m.name.trim().toLowerCase()] = m;
    }
  });

  const getMemberContact = (name) => {
    if (!name) return { phone: '', email: '' };
    const raw = name.replace(/^(Brother|Sister|Bro\.|Sis\.|Elder|Bishop|President)\s+/i, '').trim().toLowerCase();
    const m = memberMap[raw] || memberMap[name.trim().toLowerCase()];
    return {
      phone: m ? m.phone : '',
      email: m ? m.email : '',
    };
  };

  let sacAdminMap = null;
  if (planner.sacrament_administration) {
    try {
      sacAdminMap = typeof planner.sacrament_administration === 'string' ? JSON.parse(planner.sacrament_administration) : planner.sacrament_administration;
    } catch(e) {}
  }

  const extractedItems = [];

  agendas.forEach((ag, idx) => {
    const meetingDate = ag.date;
    const meetingTime = ag.meeting_time_override || ag.start_time || '10:00 AM';
    const venue = ag.venue_override || ag.ward_branch || planner.unit_name || 'Main Chapel';
    const weekId = ag.week_id || `week_${idx + 1}`;

    // 1. Invocation (Opening Prayer)
    if (ag.opening_prayer && String(ag.opening_prayer).trim()) {
      const contact = getMemberContact(ag.opening_prayer);
      extractedItems.push({
        planner_id: plannerId,
        week_id: weekId,
        date: meetingDate,
        person: String(ag.opening_prayer).trim(),
        role: 'OPENING_PRAYER',
        topic: 'Opening Prayer',
        minutes: 2,
        venue: venue,
        meeting_time: meetingTime,
        phone: contact.phone,
        email: contact.email,
        scripture_ref: '',
        talk_link: '',
      });
    }

    // 2. Benediction (Closing Prayer)
    if (ag.closing_prayer && String(ag.closing_prayer).trim()) {
      const contact = getMemberContact(ag.closing_prayer);
      extractedItems.push({
        planner_id: plannerId,
        week_id: weekId,
        date: meetingDate,
        person: String(ag.closing_prayer).trim(),
        role: 'CLOSING_PRAYER',
        topic: 'Closing Prayer',
        minutes: 2,
        venue: venue,
        meeting_time: meetingTime,
        phone: contact.phone,
        email: contact.email,
        scripture_ref: '',
        talk_link: '',
      });
    }

    // 3. Speakers
    let speakersList = [];
    if (ag.speakers) {
      if (typeof ag.speakers === 'string') {
        try {
          const parsed = JSON.parse(ag.speakers);
          if (Array.isArray(parsed)) speakersList = parsed;
        } catch(e) {
          speakersList = ag.speakers.split('\n').filter(Boolean).map(l => ({ name: l }));
        }
      } else if (Array.isArray(ag.speakers)) {
        speakersList = ag.speakers;
      }
    }

    if (Array.isArray(speakersList)) {
      speakersList.forEach((sp, sIdx) => {
        const spName = typeof sp === 'object' && sp !== null ? sp.name : String(sp);
        if (spName && String(spName).trim()) {
          const contact = getMemberContact(spName);
          const roleLabel = sIdx === 0 ? 'SPEAKER_1' : sIdx === 1 ? 'SPEAKER_2' : sIdx === 2 ? 'SPEAKER_3' : 'SPEAKER';
          extractedItems.push({
            planner_id: plannerId,
            week_id: weekId,
            date: meetingDate,
            person: String(spName).trim(),
            role: roleLabel,
            topic: (typeof sp === 'object' && sp?.topic) || 'Sacrament Talk',
            minutes: (typeof sp === 'object' && Number(sp?.minutes)) || (sIdx === 0 ? 10 : sIdx === 1 ? 10 : 15),
            venue: venue,
            meeting_time: meetingTime,
            phone: contact.phone,
            email: contact.email,
            scripture_ref: (typeof sp === 'object' && sp?.scripture_ref) || '',
            talk_link: (typeof sp === 'object' && sp?.talk_link) || '',
          });
        }
      });
    }

    // 4. Sacrament Duties
    let duties = null;
    if (ag.sacrament_duties) {
      if (typeof ag.sacrament_duties === 'string') {
        try { duties = JSON.parse(ag.sacrament_duties); } catch(e) {}
      } else if (typeof ag.sacrament_duties === 'object') {
        duties = ag.sacrament_duties;
      }
    }
    if (!duties && ag.sacrament) {
      if (typeof ag.sacrament === 'string') {
        try { duties = JSON.parse(ag.sacrament); } catch(e) {}
      } else if (typeof ag.sacrament === 'object') {
        duties = ag.sacrament;
      }
    }
    if (!duties && sacAdminMap) {
      const fromMap = sacAdminMap[weekId] || sacAdminMap[`week_${idx + 1}`] || sacAdminMap[meetingDate] || (Array.isArray(sacAdminMap) ? sacAdminMap[idx] : null);
      if (fromMap) {
        if (typeof fromMap === 'string') {
          try { duties = JSON.parse(fromMap); } catch(e) {}
        } else if (typeof fromMap === 'object') {
          duties = fromMap;
        }
      }
    }

    if (duties && typeof duties === 'object') {
      ['preparing', 'blessing', 'passing'].forEach(dutyType => {
        const list = duties[dutyType];
        if (Array.isArray(list)) {
          list.forEach(name => {
            if (name && String(name).trim()) {
              const contact = getMemberContact(name);
              extractedItems.push({
                planner_id: plannerId,
                week_id: weekId,
                date: meetingDate,
                person: String(name).trim(),
                role: `SACRAMENT_${dutyType.toUpperCase()}`,
                topic: `Sacrament ${dutyType.charAt(0).toUpperCase() + dutyType.slice(1)}`,
                minutes: 5,
                venue: venue,
                meeting_time: meetingTime,
                phone: contact.phone,
                email: contact.email,
                scripture_ref: '',
                talk_link: '',
              });
            }
          });
        }
      });
    }
  });

  // Remove obsolete assignments for this planner that are no longer in the planner
  existingAssignments.forEach(ea => {
    const stillExists = extractedItems.some(item =>
      item.date === ea.date &&
      item.person.toLowerCase() === (ea.person || '').toLowerCase() &&
      item.role === ea.role
    );
    if (!stillExists) {
      dbDelete('ASSIGNMENTS', 'assignment_id', ea.assignment_id);
    }
  });

  // Upsert extracted assignments into database
  const createdOrUpdated = [];
  extractedItems.forEach(item => {
    const existing = existingAssignments.find(ea =>
      ea.date === item.date &&
      (ea.person || '').toLowerCase() === item.person.toLowerCase() &&
      ea.role === item.role
    );

    if (existing) {
      const updates = {
        topic: item.topic || existing.topic,
        minutes: existing.minutes || item.minutes,
        venue: item.venue || existing.venue,
        meeting_time: item.meeting_time || existing.meeting_time,
        scripture_ref: item.scripture_ref || existing.scripture_ref,
        talk_link: item.talk_link || existing.talk_link,
        phone: existing.phone || item.phone,
        email: existing.email || item.email,
        updated_date: now(),
      };
      const res = dbUpdate('ASSIGNMENTS', 'assignment_id', existing.assignment_id, updates);
      createdOrUpdated.push(res.updated || { ...existing, ...updates });
    } else {
      const newAsn = {
        ...item,
        assignment_id: generateId('ASN'),
        status: 'PENDING',
        rsvp_status: 'PENDING',
        notes: '',
        created_date: now(),
        updated_date: now(),
      };
      dbInsert('ASSIGNMENTS', newAsn);
      createdOrUpdated.push(newAsn);
    }
  });

  auditLog(session.user_id, 'EXTRACT_ASSIGNMENTS', 'ASSIGNMENTS', `${createdOrUpdated.length} duties extracted`, null, { count: createdOrUpdated.length }, 'OK');
  return { ok: true, data: createdOrUpdated, count: createdOrUpdated.length };
}

function handleUpdateAssignmentRsvp(body) {
  validateRequired(body, ['assignment_id', 'rsvp_status']);
  const asn = dbFindOne('ASSIGNMENTS', 'assignment_id', body.assignment_id);
  if (!asn) throw new Error('Assignment not found');

  const updates = {
    rsvp_status: sanitizeString(body.rsvp_status),
    updated_date: now(),
  };

  const result = dbUpdate('ASSIGNMENTS', 'assignment_id', body.assignment_id, updates);
  auditLog(body.user_id || 'MEMBER_RSVP', 'RSVP', 'ASSIGNMENTS', body.assignment_id, asn, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleGetSecretaryInfo(params) {
  const session = requireAuth(params.token);
  
  const allUsers = dbReadAll('USERS');
  
  // 1. Find user with SECRETARY role
  let secretary = allUsers.find(u => u && u.role === 'SECRETARY' && !u.disabled);
  
  // 2. If not found, look for user with calling containing Executive Secretary or Secretary
  if (!secretary) {
    secretary = allUsers.find(u => u && u.calling && (
      u.calling.toLowerCase().includes('executive secretary') ||
      u.calling.toLowerCase().includes('secretary')
    ) && !u.disabled);
  }
  
  // 3. If still not found and session user is clerk/bishopric/secretary, check session user
  if (!secretary && session) {
    secretary = allUsers.find(u => u && u.user_id === session.user_id);
  }

  const defaultName = 'Oloyede Michael Oluwagbemiga';
  const defaultCalling = 'SECRETARY';

  return {
    ok: true,
    data: {
      name: secretary ? (secretary.name || secretary.preferred_name || defaultName) : defaultName,
      calling: secretary ? (secretary.calling || defaultCalling) : defaultCalling,
      phone: secretary ? secretary.phone : '',
      email: secretary ? secretary.email : '',
      signature_data_url: secretary ? (secretary.signature_data_url || '') : '',
      unit_name: secretary ? secretary.organisation : '',
    }
  };
}

function handleDeleteAssignment(body) {
  const session = requirePermission(body.token, 'ASSIGNMENT_EDIT');
  validateRequired(body, ['assignment_id']);
  
  const old = dbDelete('ASSIGNMENTS', 'assignment_id', body.assignment_id);
  auditLog(session.user_id, 'DELETE', 'ASSIGNMENTS', body.assignment_id, old, null, 'OK');
  return { ok: true };
}

function handleSuggestMembers(params) {
  const session = requireAuth(params.token);
  const members = suggestMembersForRole(params.role, params.date);
  return { ok: true, data: members };
}

function updateMemberAssignmentStats(personName, role, date) {
  try {
    const member = dbFindOne('MEMBERS_LIST', 'name', personName);
    if (!member) return;
    
    const updates = {
      total_assignments: (sanitizeNumber(member.total_assignments, 0)) + 1,
      last_assigned_date: date || today(),
    };
    
    if (role === 'SPEAKER' || role === 'YOUTH_SPEAKER') {
      updates.spoken_count = (sanitizeNumber(member.spoken_count, 0)) + 1;
    }
    if (role === 'OPENING_PRAYER' || role === 'CLOSING_PRAYER') {
      updates.prayers_count = (sanitizeNumber(member.prayers_count, 0)) + 1;
    }
    
    updates.readiness_score = calculateReadinessScore(
      updates.spoken_count || member.spoken_count,
      updates.last_assigned_date
    );
    
    dbUpdate('MEMBERS_LIST', 'name', personName, updates);
  } catch(e) {
    Logger.log('Error updating member stats for ' + personName + ': ' + e.message);
  }
}

// ─── Member Handlers ─────────────────────────────────────────────────────────

function handleListMembers(params) {
  const session = requirePermission(params.token, 'MEMBER_VIEW');
  const members = dbReadAll('MEMBERS_LIST');
  
  // Auto-generate 6-character uppercase alphanumeric ID for any existing member missing it
  const existingIds = new Set(members.map(m => m.members_id || m.member_id).filter(Boolean));
  
  members.forEach(m => {
    let id = m.members_id || m.member_id;
    if (!id || String(id).trim() === '') {
      id = generateMemberId(existingIds);
      existingIds.add(id);
      m.members_id = id;
      m.member_id = id;
      try {
        dbUpdate('MEMBERS_LIST', 'name', m.name, { members_id: id, member_id: id });
      } catch(e) {
        Logger.log('Note on auto-generating member ID: ' + e.message);
      }
    } else {
      m.members_id = String(id).trim();
      m.member_id = String(id).trim();
    }
  });

  return { ok: true, data: members };
}

function handleCreateMember(body) {
  const session = requirePermission(body.token, 'MEMBER_EDIT');
  validateRequired(body, ['name']);
  
  const existing = dbFindOne('MEMBERS_LIST', 'name', sanitizeString(body.name));
  if (existing) throw new Error('A member with this name already exists');
  
  const existingMembers = dbReadAll('MEMBERS_LIST');
  const existingIds = new Set(existingMembers.map(m => m.members_id || m.member_id).filter(Boolean));
  const mId = sanitizeString(body.members_id || body.member_id) || generateMemberId(existingIds);
  existingIds.add(mId);

  const member = {
    members_id: mId,
    member_id: mId,
    name: sanitizeString(body.name),
    gender: sanitizeString(body.gender),
    age: sanitizeNumber(body.age, 0),
    phone: sanitizeString(body.phone),
    email: sanitizeEmail(body.email),
    organisation: sanitizeString(body.organisation),
    status: sanitizeString(body.status || 'ACTIVE'),
    birth_date: sanitizeString(body.birth_date),
    confirmation_date: sanitizeString(body.confirmation_date || body.confirmationdate),
    calling: sanitizeString(body.calling),
    priesthood_office: sanitizeString(body.priesthood_office),
    household_id: sanitizeString(body.household_id),
    notes: sanitizeString(body.notes),
    created_date: now(),
    updated_date: now(),
    total_assignments: sanitizeNumber(body.total_assignments, 0),
    spoken_count: sanitizeNumber(body.spoken_count, 0),
    prayers_count: sanitizeNumber(body.prayers_count, 0),
    last_assigned_date: sanitizeString(body.last_assigned_date),
    readiness_score: sanitizeNumber(body.readiness_score, 100),
  };
  
  dbInsert('MEMBERS_LIST', member);
  auditLog(session.user_id, 'CREATE', 'MEMBERS_LIST', member.name, null, member, 'OK');
  return { ok: true, data: member };
}

function handleUpdateMember(body) {
  const session = requirePermission(body.token, 'MEMBER_EDIT');
  validateRequired(body, ['name']);
  
  const old = dbFindOne('MEMBERS_LIST', 'name', body.name);
  if (!old) throw new Error('Member not found');

  const mId = sanitizeString(body.members_id || body.member_id || old.members_id || old.member_id) || generateMemberId();

  const updates = {
    members_id: mId,
    member_id: mId,
    gender: body.gender !== undefined ? sanitizeString(body.gender) : old.gender,
    age: body.age !== undefined ? sanitizeNumber(body.age, 0) : old.age,
    phone: body.phone !== undefined ? sanitizeString(body.phone) : old.phone,
    email: body.email !== undefined ? sanitizeEmail(body.email) : old.email,
    organisation: body.organisation !== undefined ? sanitizeString(body.organisation) : old.organisation,
    status: body.status !== undefined ? sanitizeString(body.status) : old.status,
    birth_date: body.birth_date !== undefined ? sanitizeString(body.birth_date) : old.birth_date,
    confirmation_date: body.confirmation_date !== undefined ? sanitizeString(body.confirmation_date) : (body.confirmationdate !== undefined ? sanitizeString(body.confirmationdate) : (old.confirmation_date || old.confirmationdate || '')),
    calling: body.calling !== undefined ? sanitizeString(body.calling) : old.calling,
    priesthood_office: body.priesthood_office !== undefined ? sanitizeString(body.priesthood_office) : old.priesthood_office,
    household_id: body.household_id !== undefined ? sanitizeString(body.household_id) : old.household_id,
    notes: body.notes !== undefined ? sanitizeString(body.notes) : old.notes,
    updated_date: now(),
  };
  
  const result = dbUpdate('MEMBERS_LIST', 'name', body.name, updates);
  auditLog(session.user_id, 'UPDATE', 'MEMBERS_LIST', body.name, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleDeleteMember(body) {
  const session = requirePermission(body.token, 'MEMBER_EDIT');
  validateRequired(body, ['name']);
  
  const old = dbDelete('MEMBERS_LIST', 'name', body.name);
  auditLog(session.user_id, 'DELETE', 'MEMBERS_LIST', body.name, old, null, 'OK');
  return { ok: true };
}

function handleBatchDeleteMembers(body) {
  const session = requirePermission(body.token, 'MEMBER_EDIT');
  let names = [];
  if (Array.isArray(body.names)) {
    names = body.names;
  } else if (typeof body.names === 'string') {
    try { names = JSON.parse(body.names); } catch(e) { names = [body.names]; }
  }

  if (!names || names.length === 0) throw new Error('No member names provided for deletion');

  let deletedCount = 0;
  names.forEach(name => {
    try {
      dbDelete('MEMBERS_LIST', 'name', name);
      deletedCount++;
    } catch(e) {}
  });

  auditLog(session.user_id, 'BATCH_DELETE', 'MEMBERS_LIST', names.join(','), null, `${deletedCount} members deleted`, 'OK');
  return { ok: true, deletedCount: deletedCount };
}

function handleBatchImportMembers(body) {
  const session = requirePermission(body.token, 'MEMBER_EDIT');
  let list = [];
  if (Array.isArray(body.members)) {
    list = body.members;
  } else if (typeof body.members === 'string') {
    try { list = JSON.parse(body.members); } catch(e) { throw new Error('Invalid members JSON'); }
  }

  if (!list || list.length === 0) throw new Error('No members to import');

  const mode = sanitizeString(body.mode).toUpperCase() || 'MERGE';

  if (mode === 'OVERWRITE') {
    const ss = getSpreadsheet();
    const sheet = ss.getSheetByName('MEMBERS_LIST');
    if (sheet && sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).clearContent();
    }
  }

  const existingMembers = mode === 'OVERWRITE' ? [] : dbReadAll('MEMBERS_LIST');
  const existingIds = new Set(existingMembers.map(m => m.members_id || m.member_id).filter(Boolean));

  let count = 0;
  list.forEach(item => {
    if (!item || !item.name || !String(item.name).trim()) return;
    const cleanName = sanitizeString(item.name);
    const existing = mode === 'OVERWRITE' ? null : dbFindOne('MEMBERS_LIST', 'name', cleanName);

    const mId = sanitizeString(item.members_id || item.member_id || (existing && (existing.members_id || existing.member_id))) || generateMemberId(existingIds);
    existingIds.add(mId);

    const record = {
      members_id: mId,
      member_id: mId,
      name: cleanName,
      gender: sanitizeString(item.gender),
      age: sanitizeNumber(item.age, 0),
      phone: sanitizeString(item.phone),
      email: sanitizeEmail(item.email),
      organisation: sanitizeString(item.organisation),
      status: sanitizeString(item.status || 'ACTIVE'),
      birth_date: sanitizeString(item.birth_date),
      confirmation_date: sanitizeString(item.confirmation_date || item.confirmationdate || (existing && (existing.confirmation_date || existing.confirmationdate)) || ''),
      calling: sanitizeString(item.calling),
      priesthood_office: sanitizeString(item.priesthood_office),
      household_id: sanitizeString(item.household_id),
      notes: sanitizeString(item.notes),
      created_date: (existing && existing.created_date) || now(),
      updated_date: now(),
      total_assignments: sanitizeNumber(item.total_assignments, (existing && existing.total_assignments) || 0),
      spoken_count: sanitizeNumber(item.spoken_count, (existing && existing.spoken_count) || 0),
      prayers_count: sanitizeNumber(item.prayers_count, (existing && existing.prayers_count) || 0),
      last_assigned_date: sanitizeString(item.last_assigned_date || (existing && existing.last_assigned_date) || ''),
      readiness_score: sanitizeNumber(item.readiness_score, (existing && existing.readiness_score) || 100),
    };

    if (existing) {
      dbUpdate('MEMBERS_LIST', 'name', cleanName, record);
    } else {
      dbInsert('MEMBERS_LIST', record);
    }
    count++;
  });

  auditLog(session.user_id, 'BATCH_IMPORT', 'MEMBERS_LIST', mode, null, `${count} members imported (${mode})`, 'OK');
  return { ok: true, count: count, mode: mode };
}

function handleGetMembersAnalytics(params) {
  const session = requirePermission(params.token, 'MEMBER_VIEW');
  const year = sanitizeNumber(params.year, new Date().getFullYear());
  
  const members = dbReadAll('MEMBERS_LIST');
  const assignments = dbReadAll('ASSIGNMENTS');
  const planners = dbReadAll('PLANNERS');
  
  return {
    ok: true,
    data: {
      year: year,
      total_members: members.length,
      active_members: members.filter(m => String(m.status).toUpperCase() === 'ACTIVE').length,
    }
  };
}

// ─── Hymn & Music Handlers ───────────────────────────────────────────────────

const BUNDLED_HYMNS_GS = [
  { number: 1, title: 'The Morning Breaks', type: 'Opening', theme: 'Restoration, Second Coming, Light, Zion' },
  { number: 2, title: 'The Spirit of God', type: 'Opening', theme: 'Restoration, Holy Ghost, Praise, Temple, Second Coming' },
  { number: 3, title: 'Now Let Us Rejoice', type: 'Opening', theme: 'Restoration, Joy, Second Coming, Deliverance' },
  { number: 4, title: 'Truth Eternal', type: 'Closing', theme: 'Truth, Restoration, Courage, Faith' },
  { number: 5, title: 'High on the Mountain Top', type: 'Opening', theme: 'Gathering, Zion, Temple, Restoration' },
  { number: 6, title: 'Redeemer of Israel', type: 'Opening', theme: 'Jesus Christ, Deliverance, Gathering, Refuge' },
  { number: 7, title: 'Israel, Israel, God Is Calling', type: 'Opening', theme: 'Gathering, Zion, Missionary Work, Obedience' },
  { number: 8, title: 'Awake and Arise', type: 'Opening', theme: 'Zion, Restoration, Diligence, Praise' },
  { number: 19, title: 'We Thank Thee, O God, for a Prophet', type: 'Opening', theme: 'Prophets, Guidance, Gratitude, Restoration, Protection' },
  { number: 21, title: 'Come, Listen to a Prophet’s Voice', type: 'Opening', theme: 'Prophets, Restoration, Revelation, Truth' },
  { number: 26, title: 'Joseph Smith’s First Prayer', type: 'General', theme: 'Restoration, Prayer, Joseph Smith, First Vision, Revelation' },
  { number: 27, title: 'Praise to the Man', type: 'Opening', theme: 'Joseph Smith, Restoration, Martyrdom, Prophecy, Praise' },
  { number: 29, title: 'A Poor Wayfaring Man of Grief', type: 'Special', theme: 'Compassion, Service, Joseph Smith, Jesus Christ, Charity' },
  { number: 30, title: 'Come, Come, Ye Saints', type: 'Opening', theme: 'Pioneers, Courage, Faith, Hope, Comfort, Gathering' },
  { number: 58, title: 'Come, Ye Children of the Lord', type: 'Opening', theme: 'Praise, Second Coming, Joy, Worship' },
  { number: 60, title: 'Battle Hymn of the Republic', type: 'Opening', theme: 'Praise, Second Coming, Victory, Truth, Justice' },
  { number: 64, title: 'On This Day of Joy and Gladness', type: 'Opening', theme: 'Sabbath, Praise, Joy, Worship' },
  { number: 72, title: 'Praise to the Lord, the Almighty', type: 'Opening', theme: 'Praise, Creation, Gratitude, Sovereignty of God' },
  { number: 85, title: 'How Firm a Foundation', type: 'Opening', theme: 'Faith, Comfort, Scripture, Trials, Jesus Christ' },
  { number: 89, title: 'The Lord Is My Light', type: 'Opening', theme: 'Light, Guidance, Faith, Deliverance, Courage' },
  { number: 92, title: 'For the Beauty of the Earth', type: 'Opening', theme: 'Gratitude, Creation, Family, Praise, Beauty' },
  { number: 97, title: 'Lead, Kindly Light', type: 'Opening', theme: 'Guidance, Faith, Light, Humility, Peace' },
  { number: 98, title: 'I Need Thee Every Hour', type: 'Opening', theme: 'Prayer, Jesus Christ, Comfort, Peace, Temptation' },
  { number: 100, title: 'Nearer, My God, to Thee', type: 'Closing', theme: 'Prayer, Comfort, Peace, Trials, Heavenly Father' },
  { number: 108, title: 'The Lord Is My Shepherd', type: 'General', theme: 'Comfort, Guidance, Trust, Psalms, Peace' },
  { number: 112, title: 'Savior, Redeemer of My Soul', type: 'Special', theme: 'Jesus Christ, Humility, Prayer, Atonement, Forgiveness' },
  { number: 113, title: 'Our Savior’s Love', type: 'General', theme: 'Jesus Christ, Love, Peace, Atonement, Discipleship' },
  { number: 115, title: 'Come unto Him', type: 'General', theme: 'Jesus Christ, Comfort, Peace, Rest, Forgiveness' },
  { number: 116, title: 'Come, Follow Me', type: 'Opening', theme: 'Discipleship, Jesus Christ, Obedience, Eternal Life' },
  { number: 124, title: 'Be Still, My Soul', type: 'Closing', theme: 'Comfort, Peace, Faith, Grief, Hope, Heaven' },
  { number: 130, title: 'Be Thou Humble', type: 'General', theme: 'Humility, Guidance, Prayer, Revelation, Peace' },
  { number: 134, title: 'I Believe in Christ', type: 'Closing', theme: 'Testimony, Jesus Christ, Faith, Resurrection, Atonement' },
  { number: 135, title: 'My Redeemer Lives', type: 'Closing', theme: 'Resurrection, Testimony, Jesus Christ, Hope' },
  { number: 136, title: 'I Know That My Redeemer Lives', type: 'Opening', theme: 'Resurrection, Jesus Christ, Testimony, Comfort, Joy' },
  { number: 142, title: 'Sweet Hour of Prayer', type: 'General', theme: 'Prayer, Peace, Worship, Comfort, Solitude' },
  { number: 143, title: 'Let the Holy Spirit Guide', type: 'Closing', theme: 'Holy Ghost, Guidance, Peace, Protection' },
  { number: 144, title: 'Secret Prayer', type: 'Closing', theme: 'Prayer, Solitude, Peace, Humility, Revelation' },
  { number: 152, title: 'God Be with You Till We Meet Again', type: 'Closing', theme: 'Parting, Love, Blessing, Fellowship, Protection' },
  { number: 157, title: 'Thy Spirit, Lord, Has Stirred Our Souls', type: 'Closing', theme: 'Holy Ghost, Parting, Gratitude, Reverence' },
  { number: 165, title: 'Abide with Me; ’Tis Eventide', type: 'Closing', theme: 'Sabbath, Evening, Comfort, Jesus Christ, Peace' },
  { number: 169, title: 'As Now We Take the Sacrament', type: 'Sacrament', theme: 'Sacrament, Atonement, Forgiveness, Emblems, Covenants' },
  { number: 170, title: 'God, Our Father, Hear Us Pray', type: 'Sacrament', theme: 'Sacrament, Heavenly Father, Mercy, Forgiveness' },
  { number: 171, title: 'With Humble Heart', type: 'Sacrament', theme: 'Sacrament, Humility, Covenants, Reverence' },
  { number: 172, title: 'In Humility, Our Savior', type: 'Sacrament', theme: 'Sacrament, Atonement, Humility, Savior’s Grace' },
  { number: 173, title: 'While of These Emblems We Partake', type: 'Sacrament', theme: 'Sacrament, Emblems, Atonement, Forgiveness, Grace' },
  { number: 175, title: 'O God, the Eternal Father', type: 'Sacrament', theme: 'Sacrament, Heavenly Father, Jesus Christ, Atonement' },
  { number: 176, title: '’Tis Sweet to Sing the Matchless Love', type: 'Sacrament', theme: 'Sacrament, Savior’s Love, Atonement, Grace' },
  { number: 181, title: 'Jesus of Nazareth, Savior and King', type: 'Sacrament', theme: 'Sacrament, Savior, Crucifixion, Resurrection' },
  { number: 184, title: 'Upon the Cross of Calvary', type: 'Sacrament', theme: 'Sacrament, Crucifixion, Grace, Atonement' },
  { number: 185, title: 'Reverently and Meekly Now', type: 'Sacrament', theme: 'Sacrament, Reverence, Forgiveness, Repentance' },
  { number: 187, title: 'God Loved Us, So He Sent His Son', type: 'Sacrament', theme: 'Sacrament, Heavenly Father, Love, Atonement' },
  { number: 193, title: 'I Stand All Amazed', type: 'Sacrament', theme: 'Sacrament, Savior’s Grace, Crucifixion, Gethsemane, Love' },
  { number: 194, title: 'There Is a Green Hill Far Away', type: 'Sacrament', theme: 'Sacrament, Calvary, Atonement, Crucifixion' },
  { number: 195, title: 'How Great the Wisdom and the Love', type: 'Sacrament', theme: 'Sacrament, Plan of Salvation, Grace, Atonement' },
  { number: 196, title: 'Jesus, Once of Humble Birth', type: 'Sacrament', theme: 'Sacrament, Second Coming, Kingship, Resurrection' },
  { number: 199, title: 'He Is Risen!', type: 'Opening', theme: 'Easter, Resurrection, Joy, Victory over Death' },
  { number: 201, title: 'Joy to the World', type: 'Opening', theme: 'Christmas, Second Coming, Joy, Praise' },
  { number: 204, title: 'Silent Night', type: 'Closing', theme: 'Christmas, Peace, Reverence, Nativity' },
  { number: 216, title: 'We Give Thee But Thine Own', type: 'General', theme: 'Tithing, Consecration, Service, Gratitude' },
  { number: 217, title: 'Because I Have Been Given Much', type: 'Closing', theme: 'Service, Gratitude, Charity, Ministering' },
  { number: 219, title: 'Lord, I Would Follow Thee', type: 'Closing', theme: 'Discipleship, Compassion, Love, Forgiveness, Ministering' },
  { number: 223, title: 'Have I Done Any Good?', type: 'Closing', theme: 'Service, Good Works, Discipleship, Diligence' },
  { number: 227, title: 'There Is Sunshine in My Soul Today', type: 'Opening', theme: 'Joy, Peace, Light, Gratitude' },
  { number: 237, title: 'Do What Is Right', type: 'Opening', theme: 'Integrity, Courage, Righteousness, Agency' },
  { number: 239, title: 'Choose the Right', type: 'Opening', theme: 'Choices, Guidance, Agency, Holy Ghost' },
  { number: 241, title: 'Count Your Blessings', type: 'Opening', theme: 'Gratitude, Optimism, Blessings, Faith' },
  { number: 243, title: 'Let Us All Press On', type: 'Closing', theme: 'Endurance, Courage, Faith, Steadfastness' },
  { number: 249, title: 'Called to Serve', type: 'Opening', theme: 'Missionary Work, Service, Youth, Consecration' },
  { number: 270, title: 'I’ll Go Where You Want Me to Go', type: 'Closing', theme: 'Obedience, Consecration, Missionary Work, Discipleship' },
  { number: 280, title: 'Welcome, Welcome, Sabbath Morning', type: 'Opening', theme: 'Sabbath, Joy, Worship, Rest' },
  { number: 284, title: 'Sweet Is the Work', type: 'Opening', theme: 'Sabbath, Worship, Gratitude, Praise' },
  { number: 288, title: 'How Beautiful Thy Temples, Lord', type: 'General', theme: 'Temple, Covenants, Holiness, Eternal Family' },
  { number: 294, title: 'Love at Home', type: 'Closing', theme: 'Family, Love, Peace, Harmony' },
  { number: 300, title: 'Families Can Be Together Forever', type: 'Closing', theme: 'Temple, Family, Covenants, Eternal Life' },
  { number: 301, title: 'I Am a Child of God', type: 'Opening', theme: 'Identity, Heavenly Father, Guidance, Children' },
  { number: 304, title: 'Teach Me to Walk in the Light', type: 'Closing', theme: 'Guidance, Children, Light, Family, Prayer' },
  { number: 308, title: 'Love One Another', type: 'Closing', theme: 'Charity, Love, Discipleship, Commandment' },
  { number: 1001, title: 'Come, Thou Fount of Every Blessing', type: 'Opening', theme: 'Grace, Praise, Gratitude, Streams of Mercy, Atonement' },
  { number: 1002, title: 'When the Savior Comes Again', type: 'Opening', theme: 'Second Coming, Peace, Joy, Millennial Reign, Hope' },
  { number: 1003, title: 'It Is Well with My Soul', type: 'Closing', theme: 'Peace, Faith, Comfort, Atonement, Trials, Assurance' },
  { number: 1004, title: 'I Will Walk with Jesus', type: 'Closing', theme: 'Discipleship, Covenants, Children, Covenant Path, Love' },
  { number: 1005, title: 'His Eye Is on the Sparrow', type: 'Special', theme: 'Comfort, Heavenly Father’s Care, Trust, Faith, Peace' },
  { number: 1006, title: 'Think a Sacred Song', type: 'General', theme: 'Music, Holy Ghost, Peace, Thoughts, Reverence' },
  { number: 1007, title: 'As Bread Is Broken', type: 'Sacrament', theme: 'Sacrament, Atonement, Emblems, Covenants, Forgiveness' },
  { number: 1008, title: 'Bread of Life, Living Water', type: 'Sacrament', theme: 'Sacrament, Jesus Christ, Living Water, Emblems, Grace' },
  { number: 1009, title: 'Gethsemane', type: 'Sacrament', theme: 'Sacrament, Gethsemane, Savior’s Love, Atonement, Calvary' },
  { number: 1010, title: 'Amazing Grace', type: 'Opening', theme: 'Grace, Deliverance, Praise, Forgiveness, Salvation' },
  { number: 1011, title: 'Holding Hands Around the World', type: 'General', theme: 'Unity, Global Church, Love, Brotherhood, Peace' },
  { number: 1012, title: 'Anytime, Anywhere', type: 'General', theme: 'Prayer, Presence of God, Comfort, Children' },
  { number: 1013, title: 'God’s Gracious Love', type: 'Opening', theme: 'Love of God, Mercy, Grace, Heavenly Father' },
  { number: 1014, title: 'My Shepherd Will Supply My Need', type: 'General', theme: 'Comfort, Shepherd, Trust, Psalm 23, Provision' },
  { number: 1015, title: 'Oh, the Deep, Deep Love of Jesus', type: 'Sacrament', theme: 'Sacrament, Savior’s Love, Grace, Vast Ocean, Atonement' },
  { number: 1016, title: 'Behold the Wounds in Jesus’ Hands', type: 'Sacrament', theme: 'Sacrament, Resurrection, Atonement, Scars, Love' },
  { number: 1017, title: 'This Is the Christ', type: 'Special', theme: 'Testimony, Apostles, Jesus Christ, Resurrection' },
  { number: 1018, title: 'Come, Lord Jesus', type: 'Closing', theme: 'Second Coming, Longing for Peace, Preparation' },
  { number: 1019, title: 'To Make a House a Home', type: 'Closing', theme: 'Family, Home, Peace, Love, Unity' },
  { number: 1020, title: 'Our Prayer to Thee', type: 'Closing', theme: 'Prophets, Prayer, Zion, Guidance, President Nelson' },
  { number: 1021, title: 'He Is Born, the Divine Christ Child', type: 'Opening', theme: 'Christmas, Nativity, Praise, Joy' },
  { number: 1022, title: 'What Child Is This?', type: 'Special', theme: 'Christmas, Nativity, Worship, Savior' },
  { number: 1023, title: 'Star Bright', type: 'General', theme: 'Christmas, Children, Star of Bethlehem, Light' },
  { number: 1031, title: 'Were You There?', type: 'Special', theme: 'Crucifixion, Easter, Gethsemane, Reverence' },
  { number: 1032, title: 'Jesus, Lover of My Soul', type: 'General', theme: 'Refuge, Comfort, Jesus Christ, Grace, Protection' },
  { number: 1033, title: 'Guide Me, O Thou Great Jehovah', type: 'Opening', theme: 'Guidance, Bread of Heaven, Pilgrimage, Deliverance' },
  { number: 1034, title: 'Be Still, My Soul (Global Collection)', type: 'Closing', theme: 'Comfort, Peace, Faith, Trust in Trials' },
  { number: 1035, title: 'As I Keep the Sabbath Day', type: 'Opening', theme: 'Sabbath, Worship, Obedience, Holy Day, Delight' },
  { number: 1036, title: 'Praise God, from Whom All Blessings Flow', type: 'Closing', theme: 'Doxology, Praise, Trinity, Gratitude, Worship' },
  { number: 1037, title: 'All Creatures of Our God and King', type: 'Opening', theme: 'Creation, Praise, Worship, Joy, Earth' },
  { number: 1038, title: 'How Great Thou Art', type: 'Opening', theme: 'Majesty of God, Praise, Creation, Atonement, Second Coming' },
  { number: 1039, title: 'Great Is Thy Faithfulness', type: 'Opening', theme: 'Faithfulness of God, Morning Mercies, Hope, Peace' },
  { number: 1040, title: 'Holy, Holy, Holy', type: 'Opening', theme: 'Holiness of God, Worship, Trinity, Praise, Purity' },
  { number: 1041, title: 'Crown Him with Many Crowns', type: 'Opening', theme: 'Kingship, Jesus Christ, Victory, Praise, Eternal King' },
  { number: 1043, title: 'Softly and Tenderly Jesus Is Calling', type: 'General', theme: 'Invitation, Repentance, Come unto Christ, Forgiveness, Rest' },
  { number: 1044, title: 'Just as I Am, Without One Plea', type: 'General', theme: 'Repentance, Grace, Atonement, Come unto Christ' },
  { number: 1045, title: 'Take Time to Be Holy', type: 'Closing', theme: 'Holiness, Prayer, Discipleship, Holy Ghost, Peace' },
  { number: 1046, title: 'Blessed Assurance', type: 'Opening', theme: 'Assurance, Testimony, Joy, Praising My Savior' },
  { number: 1049, title: 'What a Friend We Have in Jesus', type: 'General', theme: 'Friendship with Christ, Prayer, Trials, Peace, Comfort' },
  { number: 1050, title: 'I Have Decided to Follow Jesus', type: 'Closing', theme: 'Discipleship, Commitment, No Turning Back, Covenants' },
  { number: 1052, title: 'In Christ Alone', type: 'Opening', theme: 'Hope in Christ, Solid Ground, Atonement, Resurrection, Victory' },
  { number: 1055, title: 'Be Thou My Vision', type: 'Opening', theme: 'Vision, Guidance, Heavenly Father, High King of Heaven' }
];

function generateHymnSlugGS(title) {
  if (!title) return '';
  return String(title)
    .toLowerCase()
    .replace(/['’"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function generateHymnChurchUrlGS(number, title, link) {
  if (link && String(link).trim().indexOf('http') === 0) {
    return String(link).trim();
  }
  var num = Number(number);
  var isNew = num >= 1000;
  var crumb = isNew ? 'hymns-for-home-and-church' : 'hymns';
  var rawTitle = title ? String(title).replace(/^#?\d+\s*[-–—.]*\s*/, '').trim() : '';
  var slug = generateHymnSlugGS(rawTitle);
  if (slug) {
    return 'https://www.churchofjesuschrist.org/media/music/songs/' + slug + '?crumbs=' + crumb + '&order=number&lang=eng';
  }
  if (num && !isNaN(num) && num > 0) {
    return 'https://www.churchofjesuschrist.org/study/music/hymns/' + num + '?lang=eng';
  }
  return 'https://www.churchofjesuschrist.org/media/music?lang=eng';
}

function handleListHymns(params) {
  const session = requireAuth(params.token);
  let hymns = dbReadAll('HYMNS');
  
  // Auto-fallback if HYMNS table is empty
  if (hymns.length === 0) {
    hymns = BUNDLED_HYMNS_GS.map(h => ({
      ...h,
      link: h.link || generateHymnChurchUrlGS(h.number, h.title, h.link),
      updated_date: now()
    }));
  } else {
    // Ensure every hymn has an accurate link
    hymns = hymns.map(h => ({
      ...h,
      link: h.link || generateHymnChurchUrlGS(h.number, h.title, h.link)
    }));
  }

  if (params.query) {
    const q = params.query.toLowerCase();
    hymns = hymns.filter(h =>
      String(h.number).includes(q) ||
      (h.title && h.title.toLowerCase().includes(q)) ||
      (h.theme && h.theme.toLowerCase().includes(q))
    );
  }
  return { ok: true, data: hymns };
}

function handleUpdateHymn(body) {
  const session = requirePermission(body.token, 'MUSIC_EDIT');
  validateRequired(body, ['number', 'title']);
  
  const existing = dbFindOne('HYMNS', 'number', sanitizeNumber(body.number));
  
  const hymnData = {
    number: sanitizeNumber(body.number),
    title: sanitizeString(body.title),
    type: sanitizeString(body.type || 'Opening'),
    theme: sanitizeString(body.theme),
    link: body.link ? sanitizeString(body.link) : generateHymnChurchUrlGS(body.number, body.title),
    updated_date: now(),
  };
  
  if (existing) {
    dbUpdate('HYMNS', 'number', hymnData.number, hymnData);
  } else {
    dbInsert('HYMNS', hymnData);
  }
  
  auditLog(session.user_id, 'UPDATE', 'HYMNS', String(body.number), existing, hymnData, 'OK');
  return { ok: true, data: hymnData };
}

function handleSyncHymnsCatalog(body) {
  const session = requirePermission(body.token, 'MUSIC_EDIT');
  
  let count = 0;
  BUNDLED_HYMNS_GS.forEach(h => {
    const existing = dbFindOne('HYMNS', 'number', h.number);
    const rec = {
      number: h.number,
      title: h.title,
      type: h.type,
      theme: h.theme,
      link: h.link || generateHymnChurchUrlGS(h.number, h.title, h.link),
      updated_date: now()
    };
    if (existing) {
      dbUpdate('HYMNS', 'number', h.number, rec);
    } else {
      dbInsert('HYMNS', rec);
    }
    count++;
  });

  auditLog(session.user_id, 'SYNC_CATALOG', 'HYMNS', 'ALL', null, `${count} hymns synchronized with direct links`, 'OK');
  return { ok: true, count: count, message: `Successfully synchronized ${count} LDS hymns with official church links` };
}

function handleSaveMusicPlan(body) {
  const session = requirePermission(body.token, 'MUSIC_EDIT');
  validateRequired(body, ['planner_id', 'weeks']);

  const planner = dbFindOne('PLANNERS', 'planner_id', body.planner_id);
  if (!planner) throw new Error('Planner not found');

  const newStatus = sanitizeString(body.music_status || 'PENDING');
  
  let weeksList = [];
  try {
    weeksList = typeof body.weeks === 'string' ? JSON.parse(body.weeks) : body.weeks;
  } catch(e) {
    throw new Error('Invalid weeks format');
  }

  // 1. Update PLANNERS record (music_status and weeks)
  dbUpdate('PLANNERS', 'planner_id', body.planner_id, {
    music_status: newStatus,
    weeks: JSON.stringify(weeksList),
    updated_date: now(),
  });

  // 2. Sync to corresponding AGENDAS records
  const existingAgendas = dbFind('AGENDAS', a => a.planner_id === body.planner_id);
  weeksList.forEach((wk, idx) => {
    const agMatch = existingAgendas.find(a => a.week_id === wk.week_id || a.date === wk.date) || existingAgendas[idx];
    
    // Parse hymn numbers and titles
    const openParts = parseHymnNumberTitle(wk.hymns ? wk.hymns.opening : '');
    const sacParts = parseHymnNumberTitle(wk.hymns ? wk.hymns.sacrament : '');
    const closeParts = parseHymnNumberTitle(wk.hymns ? wk.hymns.closing : '');

    const agendaUpdates = {
      opening_hymn: openParts.title || (wk.hymns ? wk.hymns.opening : ''),
      opening_hymn_number: openParts.number || '',
      sacrament_hymn: sacParts.title || (wk.hymns ? wk.hymns.sacrament : ''),
      sacrament_hymn_number: sacParts.number || '',
      closing_hymn: closeParts.title || (wk.hymns ? wk.hymns.closing : ''),
      closing_hymn_number: closeParts.number || '',
      special_music: sanitizeString(wk.hymns ? wk.hymns.special : ''),
      music_director: sanitizeString(wk.music ? wk.music.director : ''),
      organist: sanitizeString(wk.music ? wk.music.accompanist : ''),
      updated_date: now(),
    };

    if (agMatch) {
      dbUpdate('AGENDAS', 'agenda_id', agMatch.agenda_id, agendaUpdates);
    }
  });

  // 3. If marked COMPLETE, auto-dismiss any pending MUSIC_INPUT_REQUEST notification for this planner
  if (newStatus === 'COMPLETE') {
    try {
      const notifs = dbFind('NOTIFICATIONS', n => {
        if (n.read) return false;
        if (n.type === 'MUSIC_INPUT_REQUEST') {
          if (n.meta && n.meta.includes(body.planner_id)) return true;
        }
        return false;
      });
      notifs.forEach(n => {
        dbUpdate('NOTIFICATIONS', 'notification_id', n.notification_id, { read: true });
      });
    } catch(e) {
      Logger.log('Notification dismissal note: ' + e.message);
    }
  }

  auditLog(session.user_id, 'SAVE_MUSIC_PLAN', 'PLANNERS', body.planner_id, { status: planner.music_status }, { status: newStatus }, 'OK');
  return { ok: true, music_status: newStatus, message: 'Music plan saved successfully' };
}

function parseHymnNumberTitle(rawStr) {
  if (!rawStr) return { number: '', title: '' };
  const str = String(rawStr).trim();
  const match = str.match(/^#?(\d+)\s*[-.:]?\s*(.*)$/);
  if (match) {
    return { number: match[1].trim(), title: match[2].trim() };
  }
  return { number: '', title: str };
}

function handleGetMusicRotation(params) {
  const session = requireAuth(params.token);
  const agendas = dbReadAll('AGENDAS');
  
  // Find recently sung sacrament hymns
  const sacAgendas = agendas
    .filter(a => a.sacrament_hymn || a.sacrament_hymn_number)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  let lastSacrament = '193 - I Stand All Amazed';
  if (sacAgendas.length > 0) {
    const top = sacAgendas[0];
    lastSacrament = top.sacrament_hymn_number
      ? `${top.sacrament_hymn_number} - ${top.sacrament_hymn}`
      : top.sacrament_hymn;
  }

  const sacramentHymnPool = [
    '#169 - As Now We Take the Sacrament',
    '#172 - In Humility, Our Savior',
    '#175 - O God, the Eternal Father',
    '#181 - Jesus of Nazareth, Savior and King',
    '#184 - Upon the Cross of Calvary',
    '#187 - God Loved Us, So He Sent His Son',
    '#193 - I Stand All Amazed',
    '#195 - How Great the Wisdom and the Love',
    '#1007 - As Bread Is Broken',
    '#1008 - Bread of Life, Living Water',
    '#1009 - Gethsemane'
  ];

  const filteredPool = sacramentHymnPool.filter(h => !lastSacrament.includes(h.replace(/^[#\d\s-]+/, '')));
  const suggestedNext = filteredPool.length > 0 ? filteredPool[0] : sacramentHymnPool[0];

  return {
    ok: true,
    data: {
      lastSacramentHymn: lastSacrament,
      suggestedNext: suggestedNext
    }
  };
}

function handleGetMusicAvailability(params) {
  const session = requireAuth(params.token);
  const raw = settingsGet('MUSIC_AVAILABILITY');
  let records = [];
  try {
    if (raw) records = JSON.parse(raw);
  } catch(e) {
    records = [];
  }
  return { ok: true, data: records };
}

function handleSaveMusicAvailability(body) {
  const session = requirePermission(body.token, 'MUSIC_EDIT');
  validateRequired(body, ['records']);
  
  const recordsStr = typeof body.records === 'string' ? body.records : JSON.stringify(body.records);
  settingsSet('MUSIC_AVAILABILITY', recordsStr);
  
  auditLog(session.user_id, 'UPDATE_AVAILABILITY', 'UNIT_SETTINGS', 'MUSIC_AVAILABILITY', null, null, 'OK');
  return { ok: true };
}


// ─── Activity Handlers ────────────────────────────────────────────────────────

function normalizeActivityRecord(act) {
  if (!act) return null;
  var id = act.activity_id || act.id || '';
  var dateVal = act.date || act.Date || act.DATE || '';
  var actTitle = act.activity || act.Activity || act.title || '';
  var org = act.organisation || act.organization || act.Organisation || act.Organization || 'Ward';
  var timeVal = act.time || act.Time || '';

  // Handle column misalignment if date was mapped to ID (e.g. "act_msp...")
  if (typeof dateVal === 'string' && dateVal.indexOf('act_') === 0) {
    id = dateVal;
    dateVal = act.activity || act.Date || '';
    actTitle = act.organisation || act.activity || 'Church Activity';
    org = act.status || act.organisation || 'Ward';
  }

  if (dateVal instanceof Date) {
    try {
      dateVal = Utilities.formatDate(dateVal, Session.getScriptTimeZone() || 'UTC', 'yyyy-MM-dd');
    } catch(e) {
      dateVal = dateVal.toISOString().split('T')[0];
    }
  } else if (typeof dateVal === 'string') {
    dateVal = sanitizeDate(dateVal);
  }

  return {
    activity_id: id,
    date: dateVal,
    activity: actTitle,
    organisation: org,
    time: timeVal,
    status: act.status || 'PLANNED',
    those_involved: act.those_involved || '',
    email_sent: !!act.email_sent,
    report_submitted: !!act.report_submitted,
    last_reminder: act.last_reminder || ''
  };
}

function handleListActivities(params) {
  const session = requireAuth(params.token);
  const rawActivities = dbReadAll('ACTIVITIES');
  const activities = rawActivities.map(normalizeActivityRecord).filter(function(a) { return !!a; });
  return { ok: true, data: activities };
}

function handleCreateActivity(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['activity', 'date']);
  
  const activity = {
    activity_id: generateId('ACT'),
    date: sanitizeDate(body.date),
    activity: sanitizeString(body.activity),
    organisation: sanitizeString(body.organisation),
    status: sanitizeString(body.status || 'PLANNED'),
    email_sent: false,
    those_involved: sanitizeString(body.those_involved),
    report_submitted: false,
    last_reminder: '',
    time: sanitizeString(body.time),
  };
  
  dbInsert('ACTIVITIES', activity);
  auditLog(session.user_id, 'CREATE', 'ACTIVITIES', activity.activity_id, null, activity, 'OK');
  return { ok: true, data: activity };
}

function handleUpdateActivity(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['activity_id']);
  
  const updates = {
    date: sanitizeDate(body.date),
    activity: sanitizeString(body.activity),
    organisation: sanitizeString(body.organisation),
    status: sanitizeString(body.status),
    those_involved: sanitizeString(body.those_involved),
    time: sanitizeString(body.time),
  };
  
  const result = dbUpdate('ACTIVITIES', 'activity_id', body.activity_id, updates);
  auditLog(session.user_id, 'UPDATE', 'ACTIVITIES', body.activity_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleDeleteActivity(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['activity_id']);
  
  const old = dbDelete('ACTIVITIES', 'activity_id', body.activity_id);
  auditLog(session.user_id, 'DELETE', 'ACTIVITIES', body.activity_id, old, null, 'OK');
  return { ok: true };
}

// ─── Checklist Handlers ───────────────────────────────────────────────────────

function handleListChecklists(params) {
  const session = requireAuth(params.token);
  let items = dbReadAll('CHECKLISTS');
  if (params.planner_id) {
    items = items.filter(c => c.planner_id === params.planner_id);
  }
  if (params.week_id) {
    items = items.filter(c => c.week_id === params.week_id);
  }
  return { ok: true, data: items };
}

function handleCreateChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['task']);
  
  const item = {
    checklist_id: generateId('CHK'),
    planner_id: sanitizeString(body.planner_id),
    week_id: sanitizeString(body.week_id),
    week_label: sanitizeString(body.week_label),
    task: sanitizeString(body.task),
    responsible: sanitizeString(body.responsible),
    status: sanitizeString(body.status || 'PENDING'),
    updated_by: session.name || session.user_id,
    updated_date: now(),
  };
  
  dbInsert('CHECKLISTS', item);
  auditLog(session.user_id, 'CREATE', 'CHECKLISTS', item.checklist_id, null, item, 'OK');
  return { ok: true, data: item };
}

function handleUpdateChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['checklist_id']);
  
  const updates = {
    status: sanitizeString(body.status),
    responsible: sanitizeString(body.responsible !== undefined ? body.responsible : ''),
    task: sanitizeString(body.task !== undefined ? body.task : ''),
    updated_by: session.name || session.user_id,
    updated_date: now(),
  };
  
  const result = dbUpdate('CHECKLISTS', 'checklist_id', body.checklist_id, updates);
  auditLog(session.user_id, 'UPDATE', 'CHECKLISTS', body.checklist_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleDeleteChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['checklist_id']);
  
  const old = dbDelete('CHECKLISTS', 'checklist_id', body.checklist_id);
  auditLog(session.user_id, 'DELETE', 'CHECKLISTS', body.checklist_id, old, null, 'OK');
  return { ok: true };
}

function handleSeedChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['planner_id', 'week_id']);
  
  const plannerId = sanitizeString(body.planner_id);
  const weekId = sanitizeString(body.week_id);
  const weekLabel = sanitizeString(body.week_label || 'Sunday Preparation');
  
  // Standard 8 Sacrament Readiness Tasks
  const standardTasks = [
    'Microphones tested',
    'Sacrament bread ready',
    'Water cups ready',
    'Sacrament table prepared & covered',
    'Hymn numbers displayed on board',
    'Podium prepared (water, program, scriptures)',
    'Speakers confirmed present on stand',
    'Presiding authority confirmed & greeted',
  ];

  // Check existing tasks for this week to avoid unnecessary duplicate seeding
  const existing = dbFind('CHECKLISTS', c => c.planner_id === plannerId && c.week_id === weekId);
  const existingTaskNames = new Set(existing.map(e => (e.task || '').trim().toLowerCase()));

  const createdItems = [];
  standardTasks.forEach(taskName => {
    if (!existingTaskNames.has(taskName.toLowerCase())) {
      const item = {
        checklist_id: generateId('CHK'),
        planner_id: plannerId,
        week_id: weekId,
        week_label: weekLabel,
        task: taskName,
        responsible: '',
        status: 'PENDING',
        updated_by: session.name || session.user_id,
        updated_date: now(),
      };
      dbInsert('CHECKLISTS', item);
      createdItems.push(item);
    }
  });

  auditLog(session.user_id, 'SEED_CHECKLIST', 'CHECKLISTS', `${createdItems.length} tasks seeded`, null, { count: createdItems.length }, 'OK');
  return { ok: true, data: createdItems, count: createdItems.length };
}

function handleResetChecklistWeek(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['planner_id', 'week_id']);
  
  const items = dbFind('CHECKLISTS', c => c.planner_id === body.planner_id && c.week_id === body.week_id);
  const updatedItems = [];
  
  items.forEach(item => {
    const res = dbUpdate('CHECKLISTS', 'checklist_id', item.checklist_id, {
      status: 'PENDING',
      updated_by: session.name || session.user_id,
      updated_date: now(),
    });
    if (res && res.updated) updatedItems.push(res.updated);
  });

  auditLog(session.user_id, 'RESET_WEEK', 'CHECKLISTS', `${updatedItems.length} items reset`, null, null, 'OK');
  return { ok: true, data: updatedItems, count: updatedItems.length };
}

function handleBulkUpdateChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['items']);
  
  const itemsList = Array.isArray(body.items) ? body.items : [];
  const results = [];
  
  itemsList.forEach(item => {
    if (!item || !item.checklist_id) return;
    const patch = {
      status: sanitizeString(item.status),
      responsible: sanitizeString(item.responsible !== undefined ? item.responsible : ''),
      updated_by: session.name || session.user_id,
      updated_date: now(),
    };
    const res = dbUpdate('CHECKLISTS', 'checklist_id', item.checklist_id, patch);
    if (res && res.updated) results.push(res.updated);
  });
  
  auditLog(session.user_id, 'BULK_UPDATE', 'CHECKLISTS', `${results.length} items`, null, null, 'OK');
  return { ok: true, data: results, count: results.length };
}

function handleBulkAssignChecklist(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['planner_id', 'week_id', 'responsible']);
  
  const items = dbFind('CHECKLISTS', c =>
    c.planner_id === body.planner_id &&
    c.week_id === body.week_id &&
    (c.status === 'PENDING' || c.status === 'false' || !c.responsible)
  );
  
  const assigned = [];
  items.forEach(item => {
    const res = dbUpdate('CHECKLISTS', 'checklist_id', item.checklist_id, {
      responsible: sanitizeString(body.responsible),
      updated_by: session.name || session.user_id,
      updated_date: now(),
    });
    if (res && res.updated) assigned.push(res.updated);
  });

  auditLog(session.user_id, 'BULK_ASSIGN', 'CHECKLISTS', `${assigned.length} items assigned`, null, { responsible: body.responsible }, 'OK');
  return { ok: true, data: assigned, count: assigned.length };
}

function handleSendChecklistReminders(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['planner_id', 'week_id']);
  
  const items = dbFind('CHECKLISTS', c => c.planner_id === body.planner_id && c.week_id === body.week_id);
  const assigned = items.filter(i => i.responsible && i.responsible.trim().length > 0);
  
  // Create in-app notifications for bishopric/admin
  notifyRoles(['ADMIN', 'BISHOPRIC'], 'CHECKLIST_REMINDER_SENT',
    'Saturday Checklist Reminders Prepared',
    `${assigned.length} Sunday preparation assignments have been checked for ${body.week_id}.`,
    { planner_id: body.planner_id, week_id: body.week_id, count: assigned.length });

  return { ok: true, count: assigned.length };
}

// ─── Todo Handlers ────────────────────────────────────────────────────────────

function handleListTodos(params) {
  const session = requireAuth(params.token);
  let todos = dbReadAll('TODOS');
  if (params.category && params.category !== 'ALL') {
    todos = todos.filter(t => t.category === params.category);
  }
  return { ok: true, data: todos };
}

function handleCreateTodo(body) {
  const session = requirePermission(body.token, 'TODO_CREATE');
  validateRequired(body, ['title']);
  
  const todo = {
    todo_id: generateId('TODO'),
    title: sanitizeString(body.title),
    details: sanitizeString(body.details),
    category: sanitizeString(body.category || 'GENERAL'),
    due_date: sanitizeDate(body.due_date),
    priority: sanitizeString(body.priority || 'MEDIUM'),
    status: sanitizeString(body.status || 'OPEN'),
    assigned_to_user_id: sanitizeString(body.assigned_to_user_id),
    assigned_to_name: sanitizeString(body.assigned_to_name),
    created_by_user_id: session.user_id,
    created_by_name: session.name || session.username,
    planner_id: sanitizeString(body.planner_id),
    week_id: sanitizeString(body.week_id),
    created_date: now(),
    updated_date: now(),
    completed_date: '',
  };
  
  dbInsert('TODOS', todo);
  auditLog(session.user_id, 'CREATE', 'TODOS', todo.todo_id, null, todo, 'OK');
  return { ok: true, data: todo };
}

function handleUpdateTodo(body) {
  const session = requirePermission(body.token, 'TODO_EDIT');
  validateRequired(body, ['todo_id']);
  
  const updates = {
    title: sanitizeString(body.title),
    details: sanitizeString(body.details),
    category: sanitizeString(body.category || 'GENERAL'),
    due_date: sanitizeDate(body.due_date),
    priority: sanitizeString(body.priority),
    status: sanitizeString(body.status),
    assigned_to_user_id: sanitizeString(body.assigned_to_user_id),
    assigned_to_name: sanitizeString(body.assigned_to_name),
    updated_date: now(),
    completed_date: body.status === 'DONE' ? now() : '',
  };
  
  const result = dbUpdate('TODOS', 'todo_id', body.todo_id, updates);
  auditLog(session.user_id, 'UPDATE', 'TODOS', body.todo_id, result.old, result.updated, 'OK');
  return { ok: true, data: result.updated };
}

function handleDeleteTodo(body) {
  const session = requirePermission(body.token, 'TODO_EDIT');
  validateRequired(body, ['todo_id']);
  
  const old = dbDelete('TODOS', 'todo_id', body.todo_id);
  auditLog(session.user_id, 'DELETE', 'TODOS', body.todo_id, old, null, 'OK');
  return { ok: true };
}

// ─── Notification Handlers ────────────────────────────────────────────────────

function handleListNotifications(params) {
  const session = requireAuth(params.token);
  const notifications = dbFind('NOTIFICATIONS', n => n.to_user_id === (params.user_id || session.user_id));
  return { ok: true, data: notifications };
}

function handleMarkNotificationRead(body) {
  const session = requireAuth(body.token);
  dbUpdate('NOTIFICATIONS', 'notification_id', body.notification_id, { read: true });
  return { ok: true };
}

function handleMarkAllNotificationsRead(body) {
  const session = requireAuth(body.token);
  const notifications = dbFind('NOTIFICATIONS', n => n.to_user_id === session.user_id && !n.read);
  notifications.forEach(n => {
    try { dbUpdate('NOTIFICATIONS', 'notification_id', n.notification_id, { read: true }); } catch(e) {}
  });
  return { ok: true };
}

// ─── Reminder Handlers ────────────────────────────────────────────────────────

function handleListReminders(params) {
  const session = requireAuth(params.token);
  let reminders = dbReadAll('REMINDERS');
  if (params.planner_id) reminders = reminders.filter(r => r.planner_id === params.planner_id);
  return { ok: true, data: reminders };
}

function handleCreateReminder(body) {
  const session = requirePermission(body.token, 'REMINDER_CREATE');
  validateRequired(body, ['to_person', 'title', 'scheduled_for_date']);
  
  const reminder = {
    reminder_id: generateId('REM'),
    planner_id: sanitizeString(body.planner_id),
    week_id: sanitizeString(body.week_id),
    assignment_id: sanitizeString(body.assignment_id),
    to_person: sanitizeString(body.to_person),
    to_user_id: sanitizeString(body.to_user_id),
    channel: sanitizeString(body.channel || 'INTERNAL'),
    title: sanitizeString(body.title),
    body: sanitizeString(body.body),
    scheduled_for_date: sanitizeDate(body.scheduled_for_date),
    status: 'SCHEDULED',
    created_by_user_id: session.user_id,
    created_date: now(),
    sent_date: '',
  };
  
  dbInsert('REMINDERS', reminder);
  auditLog(session.user_id, 'CREATE', 'REMINDERS', reminder.reminder_id, null, reminder, 'OK');
  return { ok: true, data: reminder };
}

function handleCancelReminder(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['reminder_id']);
  
  dbUpdate('REMINDERS', 'reminder_id', body.reminder_id, { status: 'CANCELLED' });
  auditLog(session.user_id, 'UPDATE', 'REMINDERS', body.reminder_id, { status: 'SCHEDULED' }, { status: 'CANCELLED' }, 'OK');
  return { ok: true };
}

/**
 * Sends email reminders to everyone with an assignment on Page 1 (Order of Service) of the Agenda.
 * Only available for Bishop and Counsellors (ADMIN / BISHOPRIC).
 * Consolidates multiple assignments per person and includes 15-minute Bishopric briefing notice.
 */
function handleSendAgendaReminders(body) {
  const session = requireAuth(body.token);
  if (session.role !== 'ADMIN' && session.role !== 'BISHOPRIC') {
    throw new Error('Only Bishops and Counsellors can send agenda email reminders.');
  }

  const agenda = body.agenda || {};
  const customRecipients = Array.isArray(body.recipients) ? body.recipients : null;
  const dateStr = agenda.date || '';
  const wardName = sanitizeString(agenda.ward_branch || 'Ward');
  const startTimeStr = sanitizeString(agenda.start_time || '9:00 AM');

  // Compute 15 minutes before start time for bishopric briefing
  let briefingTimeStr = '15 minutes before the service';
  try {
    const timeMatch = startTimeStr.match(/(\d+):(\d+)\s*(AM|PM)?/i);
    if (timeMatch) {
      let hours = parseInt(timeMatch[1], 10);
      let minutes = parseInt(timeMatch[2], 10);
      const ampm = (timeMatch[3] || '').toUpperCase();
      if (ampm === 'PM' && hours < 12) hours += 12;
      if (ampm === 'AM' && hours === 12) hours = 0;

      let totalMinutes = hours * 60 + minutes - 15;
      if (totalMinutes < 0) totalMinutes += 24 * 60;
      let bHours = Math.floor(totalMinutes / 60);
      let bMinutes = totalMinutes % 60;
      const bAmpm = bHours >= 12 ? 'PM' : 'AM';
      let bDisplayHours = bHours % 12;
      if (bDisplayHours === 0) bDisplayHours = 12;
      const bDisplayMins = bMinutes < 10 ? '0' + bMinutes : bMinutes;
      briefingTimeStr = `${bDisplayHours}:${bDisplayMins} ${bAmpm}`;
    }
  } catch (e) {}

  // Load members and users database for email lookup
  const members = dbReadAll('MEMBERS_LIST');
  const users = dbReadAll('USERS');

  function findMemberEmail(name) {
    if (!name) return '';
    const clean = String(name).replace(/^(brother|sister|elder|bishop|president|bro\.|sis\.|pres\.)\s+/i, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!clean) return '';
    
    // Check in MEMBERS_LIST
    const m = members.find(mem => {
      const memClean = String(mem.name || '').replace(/^(brother|sister|elder|bishop|president|bro\.|sis\.|pres\.)\s+/i, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      return memClean === clean || memClean.includes(clean) || clean.includes(memClean);
    });
    if (m && m.email) return m.email;

    // Check in USERS
    const u = users.find(usr => {
      const uClean = String(usr.name || usr.preferred_name || '').replace(/^(brother|sister|elder|bishop|president|bro\.|sis\.|pres\.)\s+/i, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      return uClean === clean || uClean.includes(clean) || clean.includes(uClean);
    });
    if (u && u.email) return u.email;

    return '';
  }

  // If custom recipients list is provided by frontend modal, use it
  let recipientMap = {};

  if (customRecipients && customRecipients.length > 0) {
    customRecipients.forEach(r => {
      if (r.name && r.name.trim()) {
        const key = r.name.trim();
        recipientMap[key] = {
          name: r.name.trim(),
          email: sanitizeEmail(r.email || findMemberEmail(r.name)),
          assignments: Array.isArray(r.assignments) ? r.assignments : [String(r.assignments || 'Sacrament Meeting Assignment')]
        };
      }
    });
  } else {
    // Collect from Page 1 (Order of Service)
    function addAssignment(personName, assignmentText) {
      if (!personName || typeof personName !== 'string') return;
      const cleanName = personName.trim();
      if (!cleanName || cleanName.length < 2) return;
      if (/^(tbd|none|n\/a|unassigned|brother|sister)$/i.test(cleanName)) return;

      if (!recipientMap[cleanName]) {
        recipientMap[cleanName] = {
          name: cleanName,
          email: findMemberEmail(cleanName),
          assignments: []
        };
      }
      if (!recipientMap[cleanName].assignments.includes(assignmentText)) {
        recipientMap[cleanName].assignments.push(assignmentText);
      }
    }

    // 1. Presiding & Conducting
    if (agenda.presiding) addAssignment(agenda.presiding, `Presiding Officer (${agenda.presiding_position || 'Presiding'})`);
    if (agenda.conducting) addAssignment(agenda.conducting, `Conducting Officer (${agenda.conducting_position || 'Conducting'})`);

    // Format meeting hymns for music leaders
    var hymnsInfo = [];
    if (agenda.opening_hymn) {
      hymnsInfo.push('Opening Hymn: ' + (agenda.opening_hymn_number ? '#' + agenda.opening_hymn_number + ' ' : '') + agenda.opening_hymn);
    }
    if (agenda.sacrament_hymn) {
      hymnsInfo.push('Sacrament Hymn: ' + (agenda.sacrament_hymn_number ? '#' + agenda.sacrament_hymn_number + ' ' : '') + agenda.sacrament_hymn);
    }
    if (agenda.closing_hymn) {
      hymnsInfo.push('Closing Hymn: ' + (agenda.closing_hymn_number ? '#' + agenda.closing_hymn_number + ' ' : '') + agenda.closing_hymn);
    }
    if (agenda.prelude_music) {
      hymnsInfo.push('Prelude: ' + agenda.prelude_music);
    }
    if (agenda.postlude_music) {
      hymnsInfo.push('Postlude: ' + agenda.postlude_music);
    }

    // 2. Music Leaders (Includes Meeting Music / Hymns)
    if (agenda.music_director) {
      var mdDesc = 'Music Director (Chorister)';
      if (hymnsInfo.length > 0) {
        mdDesc += ' — Program Music: ' + hymnsInfo.join(' · ');
      }
      addAssignment(agenda.music_director, mdDesc);
    }

    if (agenda.organist) {
      var orgDesc = 'Organist / Pianist';
      if (hymnsInfo.length > 0) {
        orgDesc += ' — Program Music: ' + hymnsInfo.join(' · ');
      }
      addAssignment(agenda.organist, orgDesc);
    }

    // 3. Choir Director (Includes Special Music if selected)
    if (agenda.choir_director) {
      var cdDesc = 'Choir Director';
      if (agenda.special_music && agenda.special_music.trim()) {
        cdDesc += ' — Special Music Presentation: "' + agenda.special_music.trim() + '"';
      }
      addAssignment(agenda.choir_director, cdDesc);
    }

    // 4. Prayers
    if (agenda.opening_prayer) addAssignment(agenda.opening_prayer, 'Opening Prayer (Invocation)');
    if (agenda.closing_prayer) addAssignment(agenda.closing_prayer, 'Closing Prayer (Benediction)');

    // 5. Special Music Individual item (if assigned separately)
    if (agenda.special_music && agenda.special_music.length > 3 && !/^(choir|congregation)$/i.test(agenda.special_music.trim())) {
      if (!agenda.choir_director || agenda.choir_director.indexOf(agenda.special_music) === -1) {
        addAssignment(agenda.special_music, 'Special Musical Item: "' + agenda.special_music + '"');
      }
    }

    // 5. Speakers
    let speakersArr = [];
    if (Array.isArray(body.speakers)) {
      speakersArr = body.speakers;
    } else if (agenda.speakers) {
      try {
        speakersArr = typeof agenda.speakers === 'string' ? JSON.parse(agenda.speakers) : agenda.speakers;
      } catch (e) {}
    }

    if (Array.isArray(speakersArr)) {
      speakersArr.forEach((sp, idx) => {
        if (sp.name && sp.name.trim()) {
          let desc = `Speaker / Talk #${idx + 1}`;
          if (sp.topic) desc += ` — Topic: "${sp.topic}"`;
          if (sp.scripture_ref) desc += ` (Ref: ${sp.scripture_ref})`;
          if (sp.minutes) desc += ` [${sp.minutes} Minutes]`;
          addAssignment(sp.name, desc);
        }
      });
    }
  }

  const recipientsList = Object.values(recipientMap);
  const sentList = [];
  const failedList = [];
  const missingEmailList = [];

  recipientsList.forEach(recipient => {
    if (!recipient.email) {
      missingEmailList.push(recipient);
      return;
    }

    try {
      const subject = `Sacrament Meeting Assignment Reminder — ${wardName} (${dateStr})`;
      
      const assignmentListHtml = recipient.assignments.map(a => `<li style="margin-bottom: 6px; font-size: 14px; color: #1e293b;"><strong>${a}</strong></li>`).join('');
      const assignmentListText = recipient.assignments.map(a => `• ${a}`).join('\n');

      const htmlBody = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
          <div style="text-align: center; border-bottom: 2px solid #2563eb; padding-bottom: 12px; margin-bottom: 20px;">
            <h2 style="color: #1e3a8a; margin: 0 0 4px 0; font-size: 20px;">Sacrament Meeting Assignment Reminder</h2>
            <p style="color: #64748b; margin: 0; font-size: 13px; font-weight: bold;">${wardName} · Sunday, ${dateStr}</p>
          </div>

          <p style="font-size: 15px; color: #334155; margin-bottom: 16px;">
            Dear <strong>${recipient.name}</strong>,
          </p>

          <p style="font-size: 14px; color: #334155; line-height: 1.5; margin-bottom: 16px;">
            This is a friendly reminder of your scheduled assignment(s) for the upcoming Sacrament Meeting on <strong>${dateStr}</strong> at <strong>${startTimeStr}</strong>.
          </p>

          <div style="background-color: #f8fafc; border-left: 4px solid #2563eb; padding: 14px 16px; border-radius: 6px; margin-bottom: 20px;">
            <h4 style="margin: 0 0 10px 0; color: #1e293b; font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px;">Your Assigned Service:</h4>
            <ul style="margin: 0; padding-left: 20px;">
              ${assignmentListHtml}
            </ul>
          </div>

          <!-- BISHOPRIC BRIEFING NOTICE -->
          <div style="background-color: #eff6ff; border: 1.5px dashed #3b82f6; padding: 14px 16px; border-radius: 8px; margin-bottom: 24px;">
            <p style="margin: 0 0 6px 0; font-size: 14px; font-weight: bold; color: #1e40af;">
              ⏰ Meeting with the Bishopric Before Service:
            </p>
            <p style="margin: 0; font-size: 13px; color: #1e3a8a; line-height: 1.4;">
              Please plan to meet with the Bishopric <strong>15 minutes before the start of the service</strong> (at <strong>${briefingTimeStr}</strong>) on the stand / in the Bishop's office for brief coordination and prayer.
            </p>
          </div>

          <p style="font-size: 13px; color: #475569; line-height: 1.5; margin-bottom: 24px;">
            Thank you for your willingness to serve and for your preparation to invite the Spirit into our worship service. If you have any questions or unexpected scheduling conflicts, please contact the Bishopric as soon as possible.
          </p>

          <div style="border-top: 1px solid #e2e8f0; padding-top: 14px; text-align: center; color: #94a3b8; font-size: 12px;">
            <p style="margin: 0;">Sent with reverence by the Bishopric · ${wardName}</p>
          </div>
        </div>
      `;

      const plainText = `Sacrament Meeting Assignment Reminder — ${wardName}\n\n` +
        `Dear ${recipient.name},\n\n` +
        `This is a friendly reminder of your scheduled assignment(s) for the upcoming Sacrament Meeting on ${dateStr} at ${startTimeStr}.\n\n` +
        `Your Assigned Service:\n${assignmentListText}\n\n` +
        `IMPORTANT: Please plan to meet with the Bishopric 15 minutes before the start of the service (at ${briefingTimeStr}) on the stand / in the Bishop's office for coordination and prayer.\n\n` +
        `Thank you for your devotion and service!\n\n` +
        `With regards,\n` +
        `The Bishopric · ${wardName}`;

      sendEmail(recipient.email, subject, plainText, { html: htmlBody, name: 'SM Planner' });

      // Save to REMINDERS table
      const reminderRec = {
        reminder_id: generateId('REM'),
        planner_id: sanitizeString(agenda.planner_id || ''),
        week_id: sanitizeString(agenda.week_id || ''),
        to_person: recipient.name,
        channel: 'EMAIL',
        title: subject,
        body: recipient.assignments.join('; '),
        scheduled_for_date: sanitizeDate(agenda.date),
        status: 'SENT',
        created_by_user_id: session.user_id,
        created_date: now(),
        sent_date: now(),
      };
      dbInsert('REMINDERS', reminderRec);

      sentList.push(recipient);
    } catch (err) {
      Logger.log('Failed to send reminder email to ' + recipient.email + ': ' + err.message);
      failedList.push({ ...recipient, error: err.message });
    }
  });

  auditLog(session.user_id, 'SEND_AGENDA_REMINDERS', 'AGENDAS', agenda.agenda_id || agenda.date, null, {
    sent: sentList.length,
    failed: failedList.length,
    missing_emails: missingEmailList.length
  }, 'OK');

  return {
    ok: true,
    sent_count: sentList.length,
    failed_count: failedList.length,
    missing_email_count: missingEmailList.length,
    sent: sentList,
    failed: failedList,
    missing_emails: missingEmailList,
    briefing_time: briefingTimeStr
  };
}

// ─── Bulletin Handlers ────────────────────────────────────────────────────────

function handleListBulletins(params) {
  const session = requireAuth(params.token);
  let bulletins = dbReadAll('BULLETINS');
  if (params.planner_id) bulletins = bulletins.filter(b => b.planner_id === params.planner_id);
  
  // Sort chronologically descending
  bulletins.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { ok: true, data: bulletins };
}

function handleGetBulletin(params) {
  const session = requireAuth(params.token);
  const bulletin = dbFindOne('BULLETINS', 'bulletin_id', params.bulletin_id);
  if (!bulletin) throw new Error('Bulletin not found');
  return { ok: true, data: bulletin };
}

/**
 * Computes exact Monday 00:00:00 and Sunday 23:59:59 week boundary for a bulletin's target Sunday date.
 */
function getBulletinWeekBounds(dateStr) {
  if (!dateStr) return null;
  const parts = String(dateStr).trim().split('-');
  if (parts.length !== 3) return null;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10) - 1;
  const d = parseInt(parts[2], 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return null;

  const sunday = new Date(y, m, d, 23, 59, 59, 999);
  const monday = new Date(y, m, d, 0, 0, 0, 0);
  monday.setDate(monday.getDate() - 6);
  return { monday: monday, sunday: sunday };
}

/**
 * Enriches bulletin birthday celebrants with gender, calling/organisation, ID, and LDS titles from MEMBERS_LIST.
 */
function enrichBulletinCelebrants(bulletin) {
  if (!bulletin) return bulletin;
  var celebrants = bulletin.birthday_celebrants_list;
  if (!celebrants) return bulletin;
  if (typeof celebrants === 'string') {
    try { celebrants = JSON.parse(celebrants); } catch(e) { return bulletin; }
  }
  if (!Array.isArray(celebrants) || celebrants.length === 0) return bulletin;

  var allMembers = dbReadAll('MEMBERS_LIST');
  function matchMem(a, b) {
    if (!a || !b) return false;
    var cleanA = String(a).toLowerCase().replace(/^(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').replace(/[^a-z0-9]/g, ' ').trim();
    var cleanB = String(b).toLowerCase().replace(/^(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').replace(/[^a-z0-9]/g, ' ').trim();
    if (cleanA === cleanB || cleanA.indexOf(cleanB) !== -1 || cleanB.indexOf(cleanA) !== -1) return true;
    var toksA = cleanA.split(/\s+/).filter(Boolean);
    var toksB = cleanB.split(/\s+/).filter(Boolean);
    if (!toksA.length || !toksB.length) return false;
    var setB = {};
    toksB.forEach(function(t) { setB[t] = true; });
    var inter = toksA.filter(function(t) { return setB[t]; });
    if (toksA.length >= 2 && toksB.length >= 2 && inter.length >= 2) return true;
    if (toksA.every(function(t) { return setB[t]; })) return true;
    var setA = {};
    toksA.forEach(function(t) { setA[t] = true; });
    if (toksB.every(function(t) { return setA[t]; })) return true;
    return false;
  }

  bulletin.birthday_celebrants_list = celebrants.map(function(c) {
    var rawName = (c.name || '').replace(/^🎂\s*/, '').replace(/\s*\([^)]+\)$/, '').trim();
    var matched = allMembers.find(function(m) {
      if (c.member_id && (m.member_id === c.member_id || m.members_id === c.member_id)) return true;
      return matchMem(m.name, rawName);
    });
    if (matched) {
      var gender = c.gender || matched.gender || '';
      var org = c.organisation || matched.organisation || '';
      var memId = c.member_id || matched.member_id || matched.members_id || '';
      var age = c.age !== undefined && c.age !== '' ? c.age : (matched.age || '');
      var honorific = typeof formatHonorificName === 'function'
        ? formatHonorificName(rawName, matched, gender)
        : (String(gender).toUpperCase() === 'F' ? 'Sister ' + rawName : 'Brother ' + rawName);
      return Object.assign({}, c, {
        name: honorific || c.name,
        gender: gender,
        organisation: org,
        member_id: memId,
        age: age
      });
    }
    return c;
  });
  return bulletin;
}

/**
 * Public Endpoint: Returns the currently active published ward bulletin for congregation members.
 * Accessible without authentication token.
 * Automatically filters out expired bulletins (past Sunday 11:59 PM) AND future queued bulletins (before Monday 12:00 AM).
 * Future bulletins are kept on queue and automatically become live when their week begins.
 */
function handleGetLiveBulletin(params) {
  let bulletins = dbReadAll('BULLETINS');
  let published = bulletins.filter(b => b.status === 'PUBLISHED' || b.status === 'published');

  // Support direct inspection / leadership preview if requested by ID or specific date
  if (params && params.bulletin_id) {
    const specific = published.find(b => b.bulletin_id === params.bulletin_id);
    if (specific) return { ok: true, data: enrichBulletinCelebrants(specific), is_preview: true };
  }
  if (params && params.date) {
    const specificDate = published.find(b => b.date === params.date);
    if (specificDate) return { ok: true, data: enrichBulletinCelebrants(specificDate), is_preview: true };
  }

  const nowTime = new Date();

  // Find bulletins currently active (Monday 00:00:00 to Sunday 23:59:59)
  const activeBulletins = published.filter(b => {
    const bounds = getBulletinWeekBounds(b.date);
    if (!bounds) return false;
    return nowTime >= bounds.monday && nowTime <= bounds.sunday;
  });

  if (activeBulletins.length > 0) {
    // Sort by updated_date descending
    activeBulletins.sort((a, b) => (b.updated_date || '').localeCompare(a.updated_date || ''));
    return { ok: true, data: enrichBulletinCelebrants(activeBulletins[0]) };
  }

  // Check if any upcoming bulletins are queued for future weeks (nowTime < monday)
  const queuedBulletins = published.filter(b => {
    const bounds = getBulletinWeekBounds(b.date);
    if (!bounds) return false;
    return nowTime < bounds.monday;
  });

  queuedBulletins.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  if (queuedBulletins.length > 0) {
    return {
      ok: false,
      error: 'No weekly bulletin is currently active for this week.',
      has_queued: true,
      next_queued_date: queuedBulletins[0].date,
      queued_count: queuedBulletins.length,
      message: 'The next weekly bulletin has been scheduled and will automatically become available on Monday.'
    };
  }

  return {
    ok: false,
    error: 'No weekly bulletin is currently active for this week.',
    has_queued: false
  };
}

function handleSaveBulletin(body) {
  const session = requireAuth(body.token);
  validateRequired(body, ['date']);
  
  const bulletinData = Object.fromEntries(
    Object.entries(body)
      .filter(([k]) => !['token', 'action'].includes(k))
  );
  bulletinData.updated_date = now();
  bulletinData.date = sanitizeDate(bulletinData.date);
  
  // Boolean sanitization for section switches
  const boolFields = [
    'include_class_lessons', 'show_sacrament', 'show_activities', 'show_birthdays', 'show_missionary',
    'show_temple', 'show_self_reliance', 'show_focus', 'show_welfare',
    'show_bishopric', 'show_upcoming', 'show_qr', 'show_cleaning'
  ];
  boolFields.forEach(bf => {
    if (bulletinData[bf] !== undefined) {
      bulletinData[bf] = sanitizeBoolean(bulletinData[bf]);
    }
  });

  // Serialize array/object fields to JSON strings for Google Sheets persistence
  ['class_lessons', 'custom_links', 'activities_list', 'next_activities_list', 'birthday_celebrants_list'].forEach(kf => {
    if (bulletinData[kf] !== undefined && typeof bulletinData[kf] !== 'string') {
      try {
        bulletinData[kf] = JSON.stringify(bulletinData[kf]);
      } catch (e) {}
    }
  });

  let existing = null;
  if (body.bulletin_id) {
    existing = dbFindOne('BULLETINS', 'bulletin_id', body.bulletin_id);
  }
  if (!existing && bulletinData.date && !body.force_new) {
    existing = dbFindOne('BULLETINS', 'date', bulletinData.date);
  }

  bulletinData.status = sanitizeString(body.status || (existing ? existing.status : 'DRAFT'));

  let saveMessage = bulletinData.status === 'PUBLISHED'
    ? 'Weekly Bulletin published and saved!'
    : 'Weekly Bulletin draft saved!';

  if (bulletinData.status === 'PUBLISHED') {
    const bounds = getBulletinWeekBounds(bulletinData.date);
    const nowTime = new Date();
    if (bounds && nowTime < bounds.monday) {
      saveMessage = 'Weekly Bulletin published and placed on queue! It will automatically go live for members on Monday after the present bulletin expires.';
    } else if (bounds && nowTime > bounds.sunday) {
      saveMessage = 'Weekly Bulletin published (archived past week).';
    } else {
      saveMessage = 'Weekly Bulletin published and live for members!';
    }
  }

  if (existing) {
    const result = dbUpdate('BULLETINS', 'bulletin_id', existing.bulletin_id, bulletinData);
    auditLog(session.user_id, 'UPDATE', 'BULLETINS', existing.bulletin_id, result.old, result.updated, 'OK');
    return { ok: true, data: result.updated, message: saveMessage };
  } else {
    bulletinData.bulletin_id = body.bulletin_id || generateId('BUL');
    bulletinData.created_date = now();
    dbInsert('BULLETINS', bulletinData);
    auditLog(session.user_id, 'CREATE', 'BULLETINS', bulletinData.bulletin_id, null, bulletinData, 'OK');
    return { ok: true, data: bulletinData, message: saveMessage };
  }
}

function handleDeleteBulletin(body) {
  const session = requirePermission(body.token, 'PLANNER_EDIT');
  validateRequired(body, ['bulletin_id']);
  
  const old = dbDelete('BULLETINS', 'bulletin_id', body.bulletin_id);
  auditLog(session.user_id, 'DELETE', 'BULLETINS', body.bulletin_id, old, null, 'OK');
  return { ok: true };
}

/**
 * Auto-Drafting Engine: Extracts Sacrament Agenda, Birthdays for Mon-Sun,
 * Weekly Activities (structured table), and Next 5 Activities for a given Sunday date.
 */
function handleGetBulletinDraftData(params) {
  const session = requireAuth(params.token);
  const targetDate = sanitizeDate(params.date || today());
  
  // 1. Check existing saved bulletin
  const existingBulletin = dbFindOne('BULLETINS', 'date', targetDate);

  // 2. Fetch linked planner if provided
  let planner = params.planner_id ? dbFindOne('PLANNERS', 'planner_id', params.planner_id) : null;

  // 3. Find corresponding Week from Planner or Agenda for the Sunday under review
  let plannerWeek = null;
  let meetingType = 'SACRAMENT';
  let openingHymn = '';
  let sacramentHymn = '';
  let closingHymn = '';
  let openingPrayer = '';
  let closingPrayer = '';
  let speakersData = '';
  let specialMusic = '';
  let meetingTheme = '';

  // Helper date normalizer
  function cleanDateStr(d) {
    if (!d) return '';
    if (typeof d === 'string') return d.substring(0, 10);
    if (d instanceof Date) return Utilities.formatDate(d, Session.getScriptTimeZone() || 'UTC', 'yyyy-MM-dd');
    return String(d).substring(0, 10);
  }

  // A. Check agendas table first for this planner or date
  let allAgendas = [];
  if (params.planner_id) {
    allAgendas = dbFind('AGENDAS', a => a.planner_id === params.planner_id);
  }
  let agenda = allAgendas.find(a => cleanDateStr(a.date) === targetDate) || dbFindOne('AGENDAS', 'date', targetDate);
  if (!agenda && allAgendas.length > 0) {
    agenda = allAgendas.find(a => cleanDateStr(a.date) === targetDate) || allAgendas[0];
  }
  if (agenda && !planner && agenda.planner_id) {
    planner = dbFindOne('PLANNERS', 'planner_id', agenda.planner_id);
  }

  // B. Check planner.weeks embedded JSON
  if (planner && planner.weeks) {
    try {
      const parsedWeeks = typeof planner.weeks === 'string' ? JSON.parse(planner.weeks) : planner.weeks;
      if (Array.isArray(parsedWeeks) && parsedWeeks.length > 0) {
        plannerWeek = parsedWeeks.find(w => cleanDateStr(w.date) === targetDate) || parsedWeeks[0];
      }
    } catch (e) {}
  }

  // C. Extract Sacrament Meeting Details from Agenda or Planner Week
  const sourceObj = agenda || plannerWeek || {};
  meetingType = sourceObj.type_of_meeting || sourceObj.meeting_type || 'SACRAMENT';
  meetingTheme = sourceObj.other_meeting_specify || sourceObj.theme || '';
  const isCanceledMeeting = !!sourceObj.is_canceled;
  const cancelReasonMeeting = sourceObj.cancel_reason || '';
  
  // Format hymns with both number and title together
  function formatHymn(numVal, titleVal) {
    let num = String(numVal || '').replace(/^#/, '').trim();
    let title = String(titleVal || '').trim();
    if (title.startsWith('#') || /^\d+\s*[-–—.]/.test(title)) return title;
    if (num && title) return num + ' — ' + title;
    if (num) return '#' + num;
    return title;
  }

  // 4. Member directory and title helpers
  const allMembers = dbReadAll('MEMBERS_LIST');

  function formatHonorific(rawName) {
    if (!rawName) return '';
    var str = String(rawName).split(/[—–-]/)[0].trim();
    if (!str) return '';
    if (/^(Brother|Sister|Elder|Bishop|President|Patriarch)\b/i.test(str)) {
      return str;
    }
    // Clean short prefixes
    var cleanBase = str.replace(/^(bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').trim();
    if (!cleanBase) return str;

    if (Array.isArray(allMembers)) {
      var match = allMembers.find(function(m) {
        if (!m || !m.name) return false;
        var cleanM = String(m.name).replace(/^(Brother|Sister|Elder|Bishop|President|Patriarch|bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').trim();
        return cleanM.toLowerCase() === cleanBase.toLowerCase();
      });
      if (match) {
        var calling = (match.calling || match.callings || '').toLowerCase();
        var gender = (match.gender || match.sex || '').toUpperCase();
        var isMale = gender === 'M' || gender === 'MALE';
        var isFemale = gender === 'F' || gender === 'FEMALE';
        if (calling.indexOf('bishop') !== -1) return 'Bishop ' + cleanBase;
        if (calling.indexOf('president') !== -1) return 'President ' + cleanBase;
        if (isMale) return 'Brother ' + cleanBase;
        if (isFemale || calling.indexOf('relief society') !== -1 || calling.indexOf('young women') !== -1 || calling.indexOf('primary president') !== -1) {
          return 'Sister ' + cleanBase;
        }
        return 'Brother ' + cleanBase;
      }
    }
    return 'Brother ' + cleanBase;
  }

  openingHymn = formatHymn(sourceObj.opening_hymn_number, sourceObj.opening_hymn);
  sacramentHymn = formatHymn(sourceObj.sacrament_hymn_number, sourceObj.sacrament_hymn);
  closingHymn = formatHymn(sourceObj.closing_hymn_number, sourceObj.closing_hymn);

  openingPrayer = sourceObj.opening_prayer ? formatHonorific(sourceObj.opening_prayer) : '';
  closingPrayer = sourceObj.closing_prayer ? formatHonorific(sourceObj.closing_prayer) : '';
  specialMusic = sourceObj.special_music || sourceObj.special_musical_number || '';
  
  // Speakers: Only populate names with prefixes (no topics)
  if (meetingType === 'FAST_SUNDAY') {
    speakersData = 'Bearing of Testimonies by the Congregation';
  } else {
    var rawSp = sourceObj.speakers;
    if (typeof rawSp === 'string') {
      try {
        var parsedSp = JSON.parse(rawSp);
        if (Array.isArray(parsedSp)) {
          speakersData = parsedSp.map(function(s) {
            var n = s.name || s.speaker_name || '';
            return n ? formatHonorific(n) : '';
          }).filter(function(x) { return !!x; }).join('\n');
        } else {
          speakersData = rawSp.split('\n').map(function(l) {
            var n = l.split(/[—–-]/)[0].trim();
            return n ? formatHonorific(n) : '';
          }).filter(function(x) { return !!x; }).join('\n');
        }
      } catch(e) {
        speakersData = rawSp.split('\n').map(function(l) {
          var n = l.split(/[—–-]/)[0].trim();
          return n ? formatHonorific(n) : '';
        }).filter(function(x) { return !!x; }).join('\n');
      }
    } else if (Array.isArray(rawSp)) {
      speakersData = rawSp.map(function(s) {
        var n = s.name || s.speaker_name || '';
        return n ? formatHonorific(n) : '';
      }).filter(function(x) { return !!x; }).join('\n');
    }
  }

  // 4. Calculate Monday-to-Sunday Date Window
  const sunday = new Date(targetDate);
  const dayOfWeek = sunday.getDay();
  const monday = new Date(sunday);
  monday.setDate(sunday.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
  const weekDates = [];
  const dayNamesFull = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    weekDates.push({
      dateStr: d.toISOString().split('T')[0],
      dayName: dayNamesFull[i],
      dayIndex: i
    });
  }

  const weekDateStrings = weekDates.map(w => w.dateStr);

  function parseMemberBirthMonthDay(str) {
    if (!str) return null;
    const s = String(str).trim();
    if (!s) return null;

    const parts = s.split(/[\/\-\.\s]+/);
    if (parts.length >= 2) {
      if (parts[0].length === 4) {
        // YYYY-MM-DD
        const m = Number(parts[1]);
        const d = Number(parts[2]);
        if (!isNaN(m) && !isNaN(d) && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          return { month: m, day: d };
        }
      }

      const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
      const p0Month = monthNames.findIndex(function(m) { return parts[0].toLowerCase().indexOf(m) === 0; });
      const p1Month = monthNames.findIndex(function(m) { return parts[1].toLowerCase().indexOf(m) === 0; });
      
      if (p0Month !== -1) {
        const d = Number(parts[1]);
        if (!isNaN(d) && d >= 1 && d <= 31) return { month: p0Month + 1, day: d };
      }
      if (p1Month !== -1) {
        const d = Number(parts[0]);
        if (!isNaN(d) && d >= 1 && d <= 31) return { month: p1Month + 1, day: d };
      }

      const n1 = Number(parts[0]);
      const n2 = Number(parts[1]);
      if (!isNaN(n1) && !isNaN(n2)) {
        if (n1 > 12 && n2 <= 12) return { month: n2, day: n1 };
        if (n2 > 12 && n1 <= 12) return { month: n1, day: n2 };
        return { month: n2, day: n1 };
      }
    }
    return null;
  }

  function formatBirthdayLabelLocal(month, day) {
    const monthNames = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
    return (monthNames[month - 1] || '') + ' ' + day;
  }

  // 5. Smart Birthday Harvester (Monday to Sunday window)
  const birthdaysThisWeek = [];

  allMembers.forEach(m => {
    if (!m || !m.name) return;
    let bDateStr = m.birthdate || m.dob || '';
    if (!bDateStr && m.notes) {
      const match = m.notes.match(/(?:dob|birth(?:day|date)?|born)[:\s]*([0-9A-Za-z\/\-\.\s]+)/i);
      if (match) bDateStr = match[1].trim();
    }
    
    if (bDateStr) {
      const bDayParsed = parseMemberBirthMonthDay(bDateStr);
      if (bDayParsed) {
        weekDates.forEach(w => {
          const parts = w.dateStr.split('-');
          const wMonth = parseInt(parts[1], 10);
          const wDay = parseInt(parts[2], 10);
          if (wMonth === bDayParsed.month && wDay === bDayParsed.day) {
            const dayFormatted = formatBirthdayLabelLocal(bDayParsed.month, bDayParsed.day);
            const hName = typeof formatHonorificName === 'function' ? formatHonorificName(m.name, m, m.gender) : m.name;
            birthdaysThisWeek.push({
              name: hName || m.name,
              day: bDayParsed.day,
              dateStr: w.dateStr,
              phone: m.phone || '',
              email: m.email || '',
              birth_date: dayFormatted,
              formatted: `🎂 ${hName || m.name} (${dayFormatted})`,
              gender: m.gender || '',
              organisation: m.organisation || '',
              age: m.age || '',
              member_id: m.member_id || m.members_id || ''
            });
          }
        });
      }
    }
  });

  birthdaysThisWeek.sort((a, b) => {
    const idxA = weekDateStrings.indexOf(a.dateStr);
    const idxB = weekDateStrings.indexOf(b.dateStr);
    const wA = idxA !== -1 ? idxA : a.day;
    const wB = idxB !== -1 ? idxB : b.day;
    if (wA !== wB) return wA - wB;
    return (a.name || '').localeCompare(b.name || '');
  });
  const celebrantsText = birthdaysThisWeek.map(b => b.formatted).join('   ');

  // 6. Weekly Calendar Activities Harvester (Structured Table with Recurring Support)
  const rawActivities = dbReadAll('ACTIVITIES');
  const allActivities = rawActivities.map(normalizeActivityRecord).filter(function(a) { return !!a; });
  const weeklyActivities = allActivities.filter(act => act.date && weekDateStrings.includes(act.date));
  
  let activitiesList = [];
  weeklyActivities.forEach((act, idx) => {
    const matched = weekDates.find(w => w.dateStr === act.date);
    const scope = (act.organisation || '').toLowerCase().includes('stake') ? 'Stake' : 'Ward';
    activitiesList.push({
      id: act.activity_id || 'act_' + idx,
      day: matched ? matched.dayName : 'Activity',
      activity: act.activity || 'Church Activity',
      time: act.time || '4:30 PM',
      scope: scope,
      reoccurring: act.reoccurring !== undefined ? act.reoccurring : false,
      is_recurring: act.reoccurring !== undefined ? act.reoccurring : false,
    });
  });

  // Collect recurring activities chronologically from past bulletins (date < targetDate)
  const allBulletins = dbReadAll('BULLETINS');
  const pastBulletins = [];
  allBulletins.forEach(function(b) {
    if (b && b.date && b.date < targetDate && b.activities_list) {
      try {
        const list = typeof b.activities_list === 'string' ? JSON.parse(b.activities_list) : b.activities_list;
        if (Array.isArray(list) && list.length > 0) {
          pastBulletins.push({ date: b.date, activities: list });
        }
      } catch(e) {}
    }
  });

  // Sort past bulletins chronologically: earliest to latest
  pastBulletins.sort(function(a, b) { return (a.date || '').localeCompare(b.date || ''); });

  // Track latest recurring state for each activity
  const activityStateMap = {};
  pastBulletins.forEach(function(pb) {
    pb.activities.forEach(function(item) {
      if (!item || !item.activity) return;
      const key = (item.day || '').trim().toLowerCase() + '|' + item.activity.trim().toLowerCase();
      const isRec = !!(item.reoccurring || item.is_recurring);
      activityStateMap[key] = {
        item: item,
        isRecurring: isRec,
        date: pb.date
      };
    });
  });

  const recurringFromPast = [];
  Object.keys(activityStateMap).forEach(function(k) {
    const val = activityStateMap[k];
    if (val && val.isRecurring) {
      recurringFromPast.push({
        id: val.item.id || ('past_rec_' + recurringFromPast.length),
        day: val.item.day || 'Monday',
        activity: val.item.activity || '',
        time: val.item.time || '4:30 PM',
        scope: val.item.scope || 'Ward',
        reoccurring: true,
        is_recurring: true
      });
    }
  });

  allActivities.forEach(function(act, idx) {
    if (act.reoccurring) {
      let matchedDay = 'Monday';
      if (act.date) {
        try {
          const parts = act.date.split('-');
          if (parts.length === 3) {
            const dObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
            matchedDay = dayNamesFull[dObj.getDay() === 0 ? 6 : dObj.getDay() - 1];
          }
        } catch(e) {}
      }
      const exists = recurringFromPast.some(function(r) {
        return (r.day || '').toLowerCase() === matchedDay.toLowerCase() &&
               (r.activity || '').toLowerCase() === (act.activity || '').toLowerCase();
      });
      if (!exists) {
        recurringFromPast.push({
          id: act.activity_id || ('act_rec_' + idx),
          day: matchedDay,
          activity: act.activity || 'Church Activity',
          time: act.time || '4:30 PM',
          scope: (act.organisation || '').toLowerCase().includes('stake') ? 'Stake' : 'Ward',
          reoccurring: true,
          is_recurring: true
        });
      }
    }
  });

  // Merge recurring activities into activitiesList if not already present
  recurringFromPast.forEach(function(rec) {
    const alreadyIn = activitiesList.some(function(a) {
      return (a.day || '').toLowerCase() === (rec.day || '').toLowerCase() &&
             (a.activity || '').toLowerCase() === (rec.activity || '').toLowerCase();
    });
    if (!alreadyIn) {
      activitiesList.push(rec);
    }
  });

  if (activitiesList.length === 0) {
    activitiesList = [
      { id: 'act_1', day: 'Monday', activity: 'YSA Family Home Evening', time: '4:30 PM', scope: 'Ward', reoccurring: true, is_recurring: true },
      { id: 'act_2', day: 'Tuesday', activity: 'Institute / Seminary', time: '6:00 PM', scope: 'Ward', reoccurring: false, is_recurring: false },
      { id: 'act_3', day: 'Wednesday', activity: 'Self-Reliance Class - Personal Finances', time: '3:30 PM', scope: 'Ward', reoccurring: true, is_recurring: true },
      { id: 'act_4', day: 'Wednesday', activity: 'Self-Reliance Class - Starting & Growing My Business', time: '4:00 PM', scope: 'Ward', reoccurring: true, is_recurring: true },
      { id: 'act_5', day: 'Wednesday', activity: 'Gospel Fundamental Class', time: '5:00 PM', scope: 'Ward', reoccurring: true, is_recurring: true },
      { id: 'act_6', day: 'Thursday', activity: 'Choir Practice', time: '7:00 PM', scope: 'Ward', reoccurring: false, is_recurring: false },
      { id: 'act_7', day: 'Friday', activity: 'Youth Activity', time: '6:00 PM', scope: 'Ward', reoccurring: false, is_recurring: false },
      { id: 'act_8', day: 'Saturday', activity: 'Self-Reliance Class - Find a Better Job', time: '3:30 PM', scope: 'Ward', reoccurring: true, is_recurring: true },
      { id: 'act_9', day: 'Sunday', activity: 'Sacrament Meeting', time: '9:00 AM', scope: 'Ward', reoccurring: true, is_recurring: true },
    ];
  }

  // Sort activities by Mon-Sun
  const dayOrderMap = { 'Monday': 0, 'Tuesday': 1, 'Wednesday': 2, 'Thursday': 3, 'Friday': 4, 'Saturday': 5, 'Sunday': 6 };
  activitiesList.sort((a, b) => (dayOrderMap[a.day] !== undefined ? dayOrderMap[a.day] : 99) - (dayOrderMap[b.day] !== undefined ? dayOrderMap[b.day] : 99));

  const activitiesText = activitiesList.map(a => `${a.day}: ${a.activity} @ ${a.time} [${a.scope}]`).join('\n');

  // 7. Next 5 Upcoming Calendar Activities
  let futureActivities = allActivities.filter(act => act.date && act.date > targetDate);
  if (futureActivities.length === 0) {
    futureActivities = allActivities.filter(act => act.date && act.date !== targetDate);
  }
  futureActivities.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const next5List = futureActivities.slice(0, 5).map((act, idx) => {
    let dayName = '';
    let formattedDate = act.date;
    try {
      const parts = act.date.split('-');
      if (parts.length === 3) {
        const dObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const shortMonths = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
        dayName = shortDays[dObj.getDay()];
        formattedDate = shortMonths[dObj.getMonth()] + ' ' + dObj.getDate();
      }
    } catch(e) {}

    return {
      id: act.activity_id || 'nxt_' + idx,
      date: formattedDate || act.date,
      dayName: dayName || 'TBD',
      activity: act.activity || 'Church Activity',
      time: act.time || 'TBD',
      organisation: act.organisation || 'Ward',
      scope: (act.organisation || '').toLowerCase().includes('stake') ? 'Stake' : 'Ward',
    };
  });

  // 8. Auto-fill Unit & Stake Name
  const unitName = (planner && planner.unit_name) || (agenda && agenda.ward_branch) || settingsGet('WARD_NAME') || 'Latter-day Saint Ward';
  const stakeName = (agenda && agenda.stake_district) || settingsGet('STAKE_NAME') || '';

  return {
    ok: true,
    data: {
      existing_bulletin: existingBulletin || null,
      agenda: agenda || null,
      suggested_data: {
        date: targetDate,
        unit_name: unitName,
        stake_name: stakeName,
        meeting_type: meetingType,
        is_canceled: isCanceledMeeting,
        cancel_reason: cancelReasonMeeting,
        theme: sourceObj.other_meeting_specify || (meetingType === 'FAST_SUNDAY' ? 'Fast & Testimony Meeting' : 'Focus on Jesus Christ and His Atonement'),
        special_music: specialMusic,
        opening_hymn: openingHymn,
        sacrament_hymn: sacramentHymn,
        closing_hymn: closingHymn,
        opening_prayer: openingPrayer,
        closing_prayer: closingPrayer,
        speakers: speakersData,
        birthdays: celebrantsText || 'Wishing all our members celebrating birthdays this week peace and joy!',
        birthday_celebrants_list: birthdaysThisWeek,
        birthday_message: 'The Bishopric wishes all celebrants this week a very Happy Birthday!',
        activities: activitiesText,
        activities_list: activitiesList,
        next_activities_list: next5List,
        include_class_lessons: false,
        class_lessons: [
          { className: 'Elders Quorum', topic: 'Following the Living Prophet', reference: 'General Conference', link: 'https://www.churchofjesuschrist.org/study/general-conference' },
          { className: 'Relief Society', topic: 'Covenants and Discipleship', reference: 'General Conference', link: 'https://www.churchofjesuschrist.org/study/general-conference' },
          { className: 'Youth', topic: 'Come, Follow Me: Youth Study', reference: 'For the Strength of Youth', link: 'https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church' },
          { className: 'Primary', topic: 'Jesus Loves Me and Gives Me Hope', reference: 'Primary Manual', link: 'https://www.churchofjesuschrist.org/study/manual/come-follow-me-for-home-and-church' },
        ],
        bishopric_message: 'Welcome to our Sacrament Service. May the Spirit of the Lord fill your heart as we partake of the Sacrament and worship our Savior Jesus Christ.',
        cleaning_group: 'Elders Quorum & Relief Society Group 1',
        cleaning_date: weekDates[5].dateStr,
        cleaning_time: '16:00', // Default: 4:00 PM per specification
        cleaning_instructions: 'Please arrive promptly with your family. All cleaning supplies provided at the custodial closet.',
        missionaries: 'Elder Johnson & Elder Smith (Ghana Accra Mission)\nSister Davis & Sister Okafor (Nigeria Lagos Mission)',
        scripture_of_the_week: '"Learn of me, and listen to my words; walk in the meekness of my Spirit, and you shall have peace in me." — D&C 19:23',
        cfm_reading: 'Isaiah 1–12',
        cfm_theme: 'September 14–20: “Though Your Sins Be as Scarlet”',
        cfm_discussion_question: 'How does the Savior’s promise to make scarlet sins "white as snow" give you hope and courage to repent daily?',
        cfm_family_challenge: 'Read Isaiah 1:18 together as a family and discuss the Savior’s cleansing power.',
        cfm_study_tip: 'Ponder what steps of repentance bring greater peace to your home.',
        qr_familysearch: 'https://www.familysearch.org',
        qr_gospel_library: 'https://www.churchofjesuschrist.org/study/gospel-library',
        qr_website: 'https://www.churchofjesuschrist.org',
        custom_links: [],
      }
    }
  };
}

function parseMemberBirthMonthDay(str) {
  if (!str) return null;
  const s = String(str).trim();
  // Format 1: YYYY-MM-DD or MM/DD/YYYY or DD/MM/YYYY
  const parts = s.split(/[\/\-\.\s]+/);
  if (parts.length >= 2) {
    // If first part is 4 digits -> YYYY-MM-DD
    if (parts[0].length === 4) {
      return { month: Number(parts[1]), day: Number(parts[2]) };
    }
    // Check if month name like "12 Aug" or "Aug 12"
    const monthNames = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    const p0Month = monthNames.findIndex(m => parts[0].toLowerCase().startsWith(m));
    const p1Month = monthNames.findIndex(m => parts[1].toLowerCase().startsWith(m));
    if (p0Month !== -1) return { month: p0Month + 1, day: Number(parts[1]) };
    if (p1Month !== -1) return { month: p1Month + 1, day: Number(parts[0]) };
    
    // Default assumption: DD/MM or MM/DD
    const n1 = Number(parts[0]);
    const n2 = Number(parts[1]);
    if (n1 > 12 && n2 <= 12) return { month: n2, day: n1 };
    if (n2 > 12 && n1 <= 12) return { month: n1, day: n2 };
    return { month: n2, day: n1 };
  }
  return null;
}

/**
 * Live Congregation Bulletin Feedback
 * Handles General Notes and Bishop Appointments with targeted notifications.
 */
function handleSubmitBulletinFeedback(body) {
  validateRequired(body, ['type', 'message']);
  
  const feedback = {
    feedback_id: generateId('FDB'),
    bulletin_id: sanitizeString(body.bulletin_id),
    date: sanitizeDate(body.date || today()),
    type: sanitizeString(body.type || 'GENERAL'), // GENERAL, BISHOP_APPOINTMENT
    member_name: sanitizeString(body.member_name || 'Anonymous'),
    phone: sanitizeString(body.phone),
    email: sanitizeEmail(body.email),
    message: sanitizeString(body.message),
    status: 'NEW',
    created_date: now(),
  };

  dbInsert('BULLETIN_FEEDBACK', feedback);

  const allUsers = dbReadAll('USERS').filter(u => !u.disabled);

  if (feedback.type === 'BISHOP_APPOINTMENT') {
    // If message is "Bishop appointment", only Bishop receives it under notification in planner
    let bishopUsers = allUsers.filter(u => {
      const calling = String(u.calling || '').toLowerCase();
      const role = String(u.role || '').toUpperCase();
      return (calling.includes('bishop') && !calling.includes('counselor')) || (role === 'BISHOPRIC' && calling.includes('bishop'));
    });
    if (bishopUsers.length === 0) {
      bishopUsers = allUsers.filter(u => u.role === 'BISHOPRIC' || u.role === 'ADMIN');
    }
    bishopUsers.forEach(u => {
      createNotification(
        u.user_id,
        'BULLETIN_FEEDBACK',
        `📅 Bishop Appointment Requested by ${feedback.member_name}`,
        `"${feedback.message}" (Contact: ${feedback.phone || feedback.email || 'None provided'})`,
        { feedback_id: feedback.feedback_id, date: feedback.date, type: feedback.type }
      );
    });
  } else {
    // If message is "General", Bishop and Counselors receive it under notification in planner
    const bishopricUsers = allUsers.filter(u => {
      const calling = String(u.calling || '').toLowerCase();
      const role = String(u.role || '').toUpperCase();
      return role === 'BISHOPRIC' || role === 'ADMIN' || calling.includes('bishop') || calling.includes('counselor');
    });
    bishopricUsers.forEach(u => {
      createNotification(
        u.user_id,
        'BULLETIN_FEEDBACK',
        `💬 General Bulletin Note from ${feedback.member_name}`,
        `"${feedback.message}" (Contact: ${feedback.phone || feedback.email || 'None provided'})`,
        { feedback_id: feedback.feedback_id, date: feedback.date, type: feedback.type }
      );
    });
  }

  return { ok: true, data: feedback, message: 'Your message has been submitted to the Bishopric.' };
}

function handleListBulletinFeedbacks(params) {
  const session = requireAuth(params.token);
  let feedbacks = dbReadAll('BULLETIN_FEEDBACK');
  if (params.bulletin_id) feedbacks = feedbacks.filter(f => f.bulletin_id === params.bulletin_id);
  if (params.date) feedbacks = feedbacks.filter(f => f.date === params.date);
  
  feedbacks.sort((a, b) => (b.created_date || '').localeCompare(a.created_date || ''));
  return { ok: true, data: feedbacks };
}

/**
 * Public Celebrant Wall of Love Notes
 * Saves and lists birthday greetings for celebrants across devices.
 */
function handleSubmitCelebrantNote(body) {
  validateRequired(body, ['celebrant_name', 'author', 'message']);
  
  const note = {
    note_id: generateId('NOT'),
    celebrant_name: sanitizeString(body.celebrant_name).toLowerCase().trim(),
    celebrant_date: sanitizeDate(body.celebrant_date || today()),
    author: sanitizeString(body.author || 'Ward Member'),
    relationship: sanitizeString(body.relationship || 'Ward Member'),
    message: sanitizeString(body.message),
    emoji: sanitizeString(body.emoji || '❤️'),
    created_date: now(),
  };

  dbInsert('CELEBRANT_NOTES', note);

  return { ok: true, data: note, message: 'Your message has been pinned to the Wall of Love!' };
}

function handleListCelebrantNotes(params) {
  validateRequired(params, ['celebrant_name']);
  const targetName = sanitizeString(params.celebrant_name).toLowerCase().trim();
  const targetDate = params.celebrant_date ? sanitizeDate(params.celebrant_date) : '';

  let notes = dbReadAll('CELEBRANT_NOTES');
  
  notes = notes.filter(n => {
    const cName = String(n.celebrant_name || '').toLowerCase().trim();
    const nameMatches = cName === targetName || cName.includes(targetName) || targetName.includes(cName);
    if (!nameMatches) return false;
    if (targetDate && n.celebrant_date) {
      return String(n.celebrant_date).trim() === targetDate;
    }
    return true;
  });

  let celebrantInfo = null;
  const allMems = dbReadAll('MEMBERS_LIST');
  function matchMemNotes(a, b) {
    if (!a || !b) return false;
    var cleanA = String(a).toLowerCase().replace(/^(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').replace(/[^a-z0-9]/g, ' ').trim();
    var cleanB = String(b).toLowerCase().replace(/^(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|bp\.|bp|eld\.|eld|pres\.|pres)\s+/i, '').replace(/[^a-z0-9]/g, ' ').trim();
    if (cleanA === cleanB || cleanA.indexOf(cleanB) !== -1 || cleanB.indexOf(cleanA) !== -1) return true;
    var toksA = cleanA.split(/\s+/).filter(Boolean);
    var toksB = cleanB.split(/\s+/).filter(Boolean);
    if (!toksA.length || !toksB.length) return false;
    var setB = {};
    toksB.forEach(function(t) { setB[t] = true; });
    var inter = toksA.filter(function(t) { return setB[t]; });
    if (toksA.length >= 2 && toksB.length >= 2 && inter.length >= 2) return true;
    if (toksA.every(function(t) { return setB[t]; })) return true;
    var setA = {};
    toksA.forEach(function(t) { setA[t] = true; });
    if (toksB.every(function(t) { return setA[t]; })) return true;
    return false;
  }

  const matchedMem = allMems.find(m => matchMemNotes(m.name, targetName));
  if (matchedMem) {
    celebrantInfo = {
      name: matchedMem.name,
      gender: matchedMem.gender || '',
      organisation: matchedMem.organisation || '',
      age: matchedMem.age || '',
      member_id: matchedMem.member_id || matchedMem.members_id || ''
    };
  }

  notes.sort((a, b) => (b.created_date || '').localeCompare(a.created_date || ''));
  return { ok: true, data: notes, celebrant_info: celebrantInfo };
}


/**
 * AI Come Follow Me Lesson Summarizer & Web URL Extractor
 */
function handleGenerateCfmFromUrl(body) {
  validateRequired(body, ['url']);
  const url = sanitizeString(body.url);

  let readingBlock = '';
  let studyTheme = '';
  let introduction = '';
  let ideasForLearning = '';
  let reflectionOptions = [];

  // Helper to clean HTML text
  function cleanText(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
      .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
      .replace(/<button\b[^<]*(?:(?!<\/button>)<[^<]*)*<\/button>/gi, '')
      .replace(/<span[^>]*class="[^"]*icon[^"]*"[^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<div[^>]*class="[^"]*imageWrapper[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&ndash;/g, '–')
      .replace(/&mdash;/g, '—')
      .replace(/&rsquo;/g, '’')
      .replace(/&lsquo;/g, '‘')
      .replace(/&rdquo;/g, '”')
      .replace(/&ldquo;/g, '“')
      .replace(/&amp;/g, '&')
      .replace(/&#8211;/g, '–')
      .replace(/&#8212;/g, '—')
      .replace(/&#8216;/g, '‘')
      .replace(/&#8217;/g, '’')
      .replace(/&#8220;/g, '“')
      .replace(/&#8221;/g, '”')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+;\s*/g, '; ')
      .replace(/\s+,\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Extract lesson number if available in URL
  const lessonMatch = url.match(/\/(\d+)(?:[^\d]|$)/);
  const lessonNum = lessonMatch ? String(Number(lessonMatch[1])) : '';

  const ideasList = [];

  try {
    const response = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });

    const html = response.getContentText();

    // 1. Extract from <title> tag
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch) {
      const fullTitle = cleanText(titleMatch[1]);
      const colonIdx = fullTitle.lastIndexOf(':');
      if (colonIdx > -1) {
        studyTheme = fullTitle.substring(0, colonIdx).replace(/\.\s*“/, ': “').trim();
        readingBlock = fullTitle.substring(colonIdx + 1).trim();
      } else {
        studyTheme = fullTitle;
      }
    }

    // 2. Reading block from h1
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match) {
      const h1Text = cleanText(h1Match[1]);
      if (h1Text) {
        readingBlock = h1Text;
      }
    }

    // 3. Title number
    const titleNumMatch = html.match(/<p[^>]*class="[^"]*title-?number[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    if (titleNumMatch) {
      const rawNum = cleanText(titleNumMatch[1]).replace(/\.\s*“/, ': “');
      if (rawNum.includes('“') || !studyTheme) {
        studyTheme = rawNum;
      }
    }

    // 4. Headings & Scripture Titles
    const sectionRegex = /<p[^>]*class="[^"]*scripture-title[^"]*"[^>]*>([\s\S]*?)<\/p>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
    let match;
    while ((match = sectionRegex.exec(html)) !== null) {
      const scriptureRef = cleanText(match[1]);
      const heading = cleanText(match[2]);
      if (scriptureRef && heading && heading.toLowerCase().indexOf('scripture helps') === -1) {
        ideasList.push(scriptureRef + ': ' + heading);
      }
    }

    // 5. Lead Introductory Paragraph
    const p1Match = html.match(/<p[^>]*id="p1"[^>]*>([\s\S]*?)<\/p>/i) ||
                    html.match(/<p[^>]*data-aid="[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    if (p1Match) {
      const text = cleanText(p1Match[1]);
      if (text.length > 50 && text.indexOf('Search') === -1 && text.indexOf('Copyright') === -1) {
        introduction = text;
      }
    }
  } catch (err) {
    Logger.log('URL fetch failed: ' + err);
  }

  const curriculumMap = {
    "1": {
            "reading": "Moses 1; Abraham 3",
            "theme": "December 29–January 4: “This Is My Work and My Glory”",
            "intro": "Before God created the earth, He revealed to Moses the vastness of His creations and the divine identity and purpose of each of His children. Knowing that we are children of God with eternal potential gives meaning and direction to our mortal experience.",
            "ideas": "1. Moses 1:1–11: I am a child of God with a divine work to do.\n2. Moses 1:12–22: I can resist Satan’s temptations through faith in Jesus Christ.\n3. Moses 1:39: God’s work and glory is to bring to pass our immortality and eternal life.\n4. Abraham 3:22–28: We were chosen in the premortal life to fulfill divine purposes on earth.",
            "rawIdeas": [
                  "Moses 1:1–11: I am a child of God with a divine work to do.",
                  "Moses 1:12–22: I can resist Satan’s temptations through faith in Jesus Christ.",
                  "Moses 1:39: God’s work and glory is to bring to pass our immortality and eternal life.",
                  "Abraham 3:22–28: We were chosen in the premortal life to fulfill divine purposes on earth."
            ],
            "reflections": [
                  "How does knowing you are a beloved child of God help you overcome discouragement and temptation? (Moses 1:4–6)",
                  "What specific truths about the premortal council give you confidence in Heavenly Father’s plan? (Abraham 3:24–26)",
                  "How can your daily actions align more closely with God’s work and glory? (Moses 1:39)"
            ]
      },
    "2": {
            "reading": "Genesis 1–2; Moses 2–3; Abraham 4–5",
            "theme": "January 5–11: “In the Beginning God Created the Heaven and the Earth”",
            "intro": "The Creation of the earth was not a random accident; it was planned and executed under Heavenly Father’s direction through Jesus Christ so that God’s children could have a place to progress, receive bodies, and make sacred covenants.",
            "ideas": "1. Genesis 1:26–28; Moses 2:26–28: We are created in the image of God with divine purpose.\n2. Genesis 2:1–3: The Sabbath is a holy day of spiritual rest and renewal.\n3. Genesis 2:18–25; Moses 3:18–25: Marriage between a man and a woman is ordained of God.\n4. Abraham 4–5: All things were created spiritually before they were naturally upon the earth.",
            "rawIdeas": [
                  "Genesis 1:26–28; Moses 2:26–28: We are created in the image of God with divine purpose.",
                  "Genesis 2:1–3: The Sabbath is a holy day of spiritual rest and renewal.",
                  "Genesis 2:18–25; Moses 3:18–25: Marriage between a man and a woman is ordained of God.",
                  "Abraham 4–5: All things were created spiritually before they were naturally upon the earth."
            ],
            "reflections": [
                  "How does recognizing God’s hand in creation inspire gratitude and reverence in your life? (Genesis 1:31)",
                  "How can you make the Sabbath a delight and a sign of your devotion to the Lord? (Genesis 2:2–3)",
                  "What can you do to honor the divine sanctity of marriage and family? (Genesis 2:24)"
            ]
      },
    "3": {
            "reading": "Genesis 3–4; Moses 4–5",
            "theme": "January 12–18: “The Fall of Adam and Eve”",
            "intro": "The Fall of Adam and Eve was an essential step in Heavenly Father’s plan of happiness. Through the Fall, mortal life began, and through the Atonement of Jesus Christ, all mankind can be redeemed from physical and spiritual death.",
            "ideas": "1. Moses 4:1–4: Jesus Christ was chosen from the beginning, while Lucifer sought to destroy agency.\n2. Moses 5:4–12: Adam and Eve offered sacrifices pointing to the Atonement of the Savior.\n3. Moses 5:10–11: Because of the Fall and Atonement, we can experience joy, redemption, and eternal life.\n4. Genesis 4:1–12; Moses 5:16–33: Obeying God’s commandments protects us from the destructive effects of sin.",
            "rawIdeas": [
                  "Moses 4:1–4: Jesus Christ was chosen from the beginning, while Lucifer sought to destroy agency.",
                  "Moses 5:4–12: Adam and Eve offered sacrifices pointing to the Atonement of the Savior.",
                  "Moses 5:10–11: Because of the Fall and Atonement, we can experience joy, redemption, and eternal life.",
                  "Genesis 4:1–12; Moses 5:16–33: Obeying God’s commandments protects us from the destructive effects of sin."
            ],
            "reflections": [
                  "Why is Adam and Eve’s transgression considered a necessary and forward step in God’s plan? (Moses 5:11)",
                  "How has understanding the Savior’s Atonement given you hope and comfort after personal mistakes? (Moses 5:9)",
                  "How can you safeguard your family against the adversary’s subtle deceptions? (Moses 4:4)"
            ]
      },
    "4": {
            "reading": "Genesis 5; Moses 6",
            "theme": "January 19–25: “Teach These Things Freely unto Your Children”",
            "intro": "Enoch felt inadequate when called to preach repentance, but the Lord promised to open his mouth and guide him. Through Enoch, God revealed the fundamental doctrine of the Gospel of Jesus Christ: faith, repentance, baptism, and receiving the Holy Ghost.",
            "ideas": "1. Moses 6:26–36: The Lord qualifies those whom He calls to do His work.\n2. Moses 6:51–62: We must teach our children the foundational doctrine of Christ freely.\n3. Moses 6:57–60: We are born again through water, the Spirit, and the blood of Christ.\n4. Moses 6:63: All things in heaven and earth bear record of Jesus Christ.",
            "rawIdeas": [
                  "Moses 6:26–36: The Lord qualifies those whom He calls to do His work.",
                  "Moses 6:51–62: We must teach our children the foundational doctrine of Christ freely.",
                  "Moses 6:57–60: We are born again through water, the Spirit, and the blood of Christ.",
                  "Moses 6:63: All things in heaven and earth bear record of Jesus Christ."
            ],
            "reflections": [
                  "When you feel inadequate in your callings or duties, how does the Lord’s promise to Enoch reassure you? (Moses 6:32–34)",
                  "How can you more intentionally teach the doctrine of Christ in your home? (Moses 6:58)",
                  "In what ways does nature and the world around you testify of the Savior? (Moses 6:63)"
            ]
      },
    "5": {
            "reading": "Moses 7",
            "theme": "January 26–February 1: “The Lord Called His People Zion”",
            "intro": "Enoch led his people to become of one heart and one mind, dwelling in righteousness until there was no poor among them. Enoch saw in vision the God of heaven weeping over the wickedness of His children, showing God’s tender compassion.",
            "ideas": "1. Moses 7:18: Zion is established when we are of one heart and one mind with no poor among us.\n2. Moses 7:28–33, 41: God is a loving Father who feels deep sorrow for the suffering of His children.\n3. Moses 7:62–67: In the last days, the Lord will gather His elect and establish Zion once again.\n4. Moses 7:69: Enoch and his city were translated and taken up into heaven.",
            "rawIdeas": [
                  "Moses 7:18: Zion is established when we are of one heart and one mind with no poor among us.",
                  "Moses 7:28–33, 41: God is a loving Father who feels deep sorrow for the suffering of His children.",
                  "Moses 7:62–67: In the last days, the Lord will gather His elect and establish Zion once again.",
                  "Moses 7:69: Enoch and his city were translated and taken up into heaven."
            ],
            "reflections": [
                  "What can you do in your home and ward to help build a spirit of unity and love (Zion)? (Moses 7:18)",
                  "How does seeing God weep for His children change your understanding of His divine character? (Moses 7:28–33)",
                  "How can you participate in gathering Israel and preparing for the Second Coming? (Moses 7:62)"
            ]
      },
    "6": {
            "reading": "Genesis 6–11; Moses 8",
            "theme": "February 2–8: “Noah Found Grace in the Eyes of the Lord”",
            "intro": "In a world filled with violence and wickedness, Noah walked with God and faithfully warned the people. The ark was a vehicle of physical and spiritual salvation, just as following living prophets and making temple covenants is today.",
            "ideas": "1. Genesis 6:8–9; Moses 8:27: Noah was just and perfect in his generations and walked with God.\n2. Genesis 6:13–22: Following the prophet’s counsel provides safety and deliverance during spiritual storms.\n3. Genesis 9:12–17: The rainbow is a reminder of God’s eternal covenant of mercy and peace.\n4. Genesis 11:1–9: Pride leads to division and confusion, while humility unites us in Christ.",
            "rawIdeas": [
                  "Genesis 6:8–9; Moses 8:27: Noah was just and perfect in his generations and walked with God.",
                  "Genesis 6:13–22: Following the prophet’s counsel provides safety and deliverance during spiritual storms.",
                  "Genesis 9:12–17: The rainbow is a reminder of God’s eternal covenant of mercy and peace.",
                  "Genesis 11:1–9: Pride leads to division and confusion, while humility unites us in Christ."
            ],
            "reflections": [
                  "How does following the living prophet provide an \"ark\" of spiritual safety for your family? (Genesis 6:22)",
                  "What covenants help you remember God’s promises when navigating life’s storms? (Genesis 9:16)",
                  "How can you guard your heart against the pride of the Tower of Babel? (Genesis 11:4)"
            ]
      },
    "7": {
            "reading": "Genesis 12–17; Abraham 1–2",
            "theme": "February 9–15: “To Be a Greater Follower of Righteousness”",
            "intro": "Abraham sought the blessings of the fathers and desired to be a greater follower of righteousness. God made an everlasting covenant with Abraham, promising that through his seed all the families of the earth would be blessed with the gospel.",
            "ideas": "1. Abraham 1:1–4: We can seek greater righteousness and peace regardless of our family background.\n2. Genesis 12:1–3; Abraham 2:8–11: The Abrahamic covenant blesses all who receive the gospel and priesthood.\n3. Genesis 13:5–13: Seeking peace and avoiding contention brings the Lord’s blessings.\n4. Genesis 15:1–6; 17:1–8: Faith in God’s promises sustains us through long periods of waiting.",
            "rawIdeas": [
                  "Abraham 1:1–4: We can seek greater righteousness and peace regardless of our family background.",
                  "Genesis 12:1–3; Abraham 2:8–11: The Abrahamic covenant blesses all who receive the gospel and priesthood.",
                  "Genesis 13:5–13: Seeking peace and avoiding contention brings the Lord’s blessings.",
                  "Genesis 15:1–6; 17:1–8: Faith in God’s promises sustains us through long periods of waiting."
            ],
            "reflections": [
                  "What steps can you take this week to become a \"greater follower of righteousness\"? (Abraham 1:2)",
                  "How does receiving temple covenants connect you to the blessings of Abraham? (Abraham 2:11)",
                  "How can you resolve contention peacefully in your home or relationships as Abraham did? (Genesis 13:8)"
            ]
      },
    "8": {
            "reading": "Genesis 18–23",
            "theme": "February 16–22: “Is Any Thing Too Hard for the Lord?”",
            "intro": "The Lord fulfilled His promise to Abraham and Sarah by blessing them with Isaac in their old age. Later, Abraham was asked to offer Isaac as a sacrifice—a similitude of God offering His Only Begotten Son.",
            "ideas": "1. Genesis 18:9–14: “Is any thing too hard for the Lord?” — Trusting God’s timing and miraculous power.\n2. Genesis 19:15–26: Fleeing temptation without looking back preserves our spiritual life.\n3. Genesis 21:1–7: God keeps His promises in His own time and way.\n4. Genesis 22:1–18: Abraham’s willingness to offer Isaac points us to Heavenly Father’s sacrifice of Jesus Christ.",
            "rawIdeas": [
                  "Genesis 18:9–14: “Is any thing too hard for the Lord?” — Trusting God’s timing and miraculous power.",
                  "Genesis 19:15–26: Fleeing temptation without looking back preserves our spiritual life.",
                  "Genesis 21:1–7: God keeps His promises in His own time and way.",
                  "Genesis 22:1–18: Abraham’s willingness to offer Isaac points us to Heavenly Father’s sacrifice of Jesus Christ."
            ],
            "reflections": [
                  "How has the Lord demonstrated in your life that nothing is too hard for Him? (Genesis 18:14)",
                  "What does it mean to you to \"not look back\" when leaving worldly habits behind? (Genesis 19:26)",
                  "How does Abraham and Isaac’s experience deepen your gratitude for the Father and the Son? (Genesis 22:8)"
            ]
      },
    "9": {
            "reading": "Genesis 24–27",
            "theme": "February 23–March 1: “The Covenant of Abraham”",
            "intro": "Abraham’s servant prayed for guidance to find a covenant wife for Isaac, and Rebekah’s kindness and willingness were recognized. The birthright blessings continued through Jacob, demonstrating the paramount value of covenant heritage.",
            "ideas": "1. Genesis 24:1–28: Seeking the Lord’s guidance in marriage and family decisions invites divine help.\n2. Genesis 24:58: Rebekah’s faithful response “I will go” shows courageous obedience.\n3. Genesis 25:29–34: We must never trade eternal birthright blessings for temporary worldly gratification.\n4. Genesis 26:1–5: The Lord renews His covenant with those who walk in righteousness.",
            "rawIdeas": [
                  "Genesis 24:1–28: Seeking the Lord’s guidance in marriage and family decisions invites divine help.",
                  "Genesis 24:58: Rebekah’s faithful response “I will go” shows courageous obedience.",
                  "Genesis 25:29–34: We must never trade eternal birthright blessings for temporary worldly gratification.",
                  "Genesis 26:1–5: The Lord renews His covenant with those who walk in righteousness."
            ],
            "reflections": [
                  "How can you seek the Lord’s guidance in major family and relationship decisions? (Genesis 24:12)",
                  "What worldly distractions tempt us to sell our spiritual birthright, and how can we choose what matters most? (Genesis 25:34)",
                  "How does Rebekah’s example of prompt service inspire your ministering? (Genesis 24:18–20)"
            ]
      },
    "10": {
            "reading": "Genesis 28–33",
            "theme": "March 2–8: “Surely the Lord Is in This Place”",
            "intro": "While traveling, Jacob dreamed of a ladder reaching from earth to heaven and received the promises of the Abrahamic covenant. After years of labor with Laban and wrestling with God in prayer, Jacob was reconciled with his brother Esau.",
            "ideas": "1. Genesis 28:10–22: The temple is the house of God and gate of heaven where we connect with eternity.\n2. Genesis 32:24–30: Earnest prayer and wrestling for spiritual blessings transforms our nature.\n3. Genesis 32:28: Jacob’s name was changed to Israel, meaning “let God prevail.”\n4. Genesis 33:1–11: Forgiving others and seeking reconciliation heals broken family relationships.",
            "rawIdeas": [
                  "Genesis 28:10–22: The temple is the house of God and gate of heaven where we connect with eternity.",
                  "Genesis 32:24–30: Earnest prayer and wrestling for spiritual blessings transforms our nature.",
                  "Genesis 32:28: Jacob’s name was changed to Israel, meaning “let God prevail.”",
                  "Genesis 33:1–11: Forgiving others and seeking reconciliation heals broken family relationships."
            ],
            "reflections": [
                  "How does worship in the temple become your \"Bethel\" — a place where you feel God’s presence? (Genesis 28:16–17)",
                  "What does it mean to you to allow God to prevail in your daily choices? (Genesis 32:28)",
                  "How can you take the initiative to bring healing or forgiveness to an estranged relationship? (Genesis 33:4)"
            ]
      },
    "11": {
            "reading": "Genesis 37–41",
            "theme": "March 9–15: “The Lord Was with Joseph”",
            "intro": "Joseph was sold into Egypt by his brothers and falsely imprisoned in Potiphar’s house, but in every circumstance “the Lord was with Joseph.” Through integrity and divine revelation, Joseph interpreted Pharaoh’s dreams and was exalted to save nations.",
            "ideas": "1. Genesis 37:1–28: Envy and bitterness harm families, while patience under trial builds character.\n2. Genesis 39:1–9: In times of temptation, we can stand firm with Joseph: “How then can I do this great wickedness, and sin against God?”\n3. Genesis 39:21–23: Even in our darkest prisons, the Lord will not abandon us.\n4. Genesis 41:14–44: The Lord prepares and exalts the humble to accomplish His saving work.",
            "rawIdeas": [
                  "Genesis 37:1–28: Envy and bitterness harm families, while patience under trial builds character.",
                  "Genesis 39:1–9: In times of temptation, we can stand firm with Joseph: “How then can I do this great wickedness, and sin against God?”",
                  "Genesis 39:21–23: Even in our darkest prisons, the Lord will not abandon us.",
                  "Genesis 41:14–44: The Lord prepares and exalts the humble to accomplish His saving work."
            ],
            "reflections": [
                  "When facing moral temptation, how can you draw upon Joseph’s strength to flee? (Genesis 39:9)",
                  "How have you felt the Lord’s comforting presence during times of unfair treatment or hardship? (Genesis 39:21)",
                  "How can you develop your spiritual gifts to bless your community and ward? (Genesis 41:16)"
            ]
      },
    "12": {
            "reading": "Genesis 42–50",
            "theme": "March 16–22: “God Meant It unto Good”",
            "intro": "When famine brought Joseph’s brothers to Egypt, Joseph forgave them with tears of compassion, testifying that God had preserved him to save lives. Jacob blessed his sons, foretelling the destiny of the house of Israel and the mission of Joseph Smith in the last days.",
            "ideas": "1. Genesis 45:1–8: Forgiveness frees our souls and allows God’s healing power to mend past wounds.\n2. Genesis 50:20: “Ye thought evil against me; but God meant it unto good” — God turns adversity into blessing.\n3. Genesis 49; JST Genesis 50:24–38: Prophecies of the latter-day seer Joseph Smith and the restoration.\n4. Genesis 50:15–21: True repentance and heartfelt reconciliation bring everlasting peace.",
            "rawIdeas": [
                  "Genesis 45:1–8: Forgiveness frees our souls and allows God’s healing power to mend past wounds.",
                  "Genesis 50:20: “Ye thought evil against me; but God meant it unto good” — God turns adversity into blessing.",
                  "Genesis 49; JST Genesis 50:24–38: Prophecies of the latter-day seer Joseph Smith and the restoration.",
                  "Genesis 50:15–21: True repentance and heartfelt reconciliation bring everlasting peace."
            ],
            "reflections": [
                  "How has God turned a past difficulty in your life into something that brought good? (Genesis 50:20)",
                  "What steps can you take to extend genuine forgiveness to those who have wronged you? (Genesis 45:5)",
                  "How does Joseph’s testimony of Jesus Christ and the Restoration strengthen your faith? (JST Genesis 50:26)"
            ]
      },
    "13": {
            "reading": "Easter",
            "theme": "March 23–29: “He Will Swallow Up Death in Victory”",
            "intro": "Easter is the celebration of the Resurrection of Jesus Christ. Through His suffering in Gethsemane and victory over the grave on the cross and empty tomb, the Savior broke the bands of death and made forgiveness, healing, and immortality available to all.",
            "ideas": "1. Isaiah 25:8–9: He will swallow up death in victory, and the Lord God will wipe away tears.\n2. Luke 24:1–35: “Why seek ye the living among the dead? He is not here, but is risen.”\n3. Alma 7:11–13: The Savior took upon Himself our pains, sicknesses, and sins that He might succor us.\n4. 1 Corinthians 15:20–22: “For as in Adam all die, even so in Christ shall all be made alive.”",
            "rawIdeas": [
                  "Isaiah 25:8–9: He will swallow up death in victory, and the Lord God will wipe away tears.",
                  "Luke 24:1–35: “Why seek ye the living among the dead? He is not here, but is risen.”",
                  "Alma 7:11–13: The Savior took upon Himself our pains, sicknesses, and sins that He might succor us.",
                  "1 Corinthians 15:20–22: “For as in Adam all die, even so in Christ shall all be made alive.”"
            ],
            "reflections": [
                  "What does the living reality of the resurrected Savior mean to you personally? (Luke 24:34)",
                  "How has the Savior’s power to heal and succor sustained you through grief or pain? (Alma 7:12)",
                  "How can your family make Easter a spiritually reverent and joyful celebration of Christ? (1 Corinthians 15:55–57)"
            ]
      },
    "14": {
            "reading": "Exodus 1–6",
            "theme": "March 30–April 5: “I Have Remembered My Covenant”",
            "intro": "When Israel groaned in Egyptian bondage, God heard their cry and remembered His covenant. The Lord called Moses at the burning bush and revealed His sacred name: “I AM THAT I AM.”",
            "ideas": "1. Exodus 1:15–22; 2:1–10: Faithful women like Shiprah, Puah, Jochebed, and Miriam preserved life with courage.\n2. Exodus 3:1–6: Holy ground is found where the Lord’s presence is reverenced.\n3. Exodus 3:11–14; 4:10–16: God strengthens those who feel inadequate in His service.\n4. Exodus 6:1–8: The Lord will redeem His people with an outstretched arm.",
            "rawIdeas": [
                  "Exodus 1:15–22; 2:1–10: Faithful women like Shiprah, Puah, Jochebed, and Miriam preserved life with courage.",
                  "Exodus 3:1–6: Holy ground is found where the Lord’s presence is reverenced.",
                  "Exodus 3:11–14; 4:10–16: God strengthens those who feel inadequate in His service.",
                  "Exodus 6:1–8: The Lord will redeem His people with an outstretched arm."
            ],
            "reflections": [
                  "How has God answered your prayers when you felt in bondage to worry or trials? (Exodus 3:7)",
                  "How can you create \"holy ground\" in your home through sacred worship? (Exodus 3:5)",
                  "When called to difficult tasks, how do you rely on the Lord’s promise: \"Certainly I will be with thee\"? (Exodus 3:12)"
            ]
      },
    "15": {
            "reading": "Exodus 7–13",
            "theme": "April 6–12: “Remember This Day”",
            "intro": "Through signs, wonders, and the Passover, the Lord delivered Israel from Egyptian captivity. The blood of the unblemished lamb on the doorposts was a profound token of the Atoning blood of Jesus Christ that saves us from spiritual death.",
            "ideas": "1. Exodus 7–11: Hardening our hearts against the Lord brings spiritual destruction.\n2. Exodus 12:1–14: The Passover lamb without blemish is a type of Jesus Christ, the Lamb of God.\n3. Exodus 12:21–28: Faithfully following the Lord’s ordinances brings spiritual protection to families.\n4. Exodus 13:3, 14–16: We must remember and teach our children the Lord’s mighty deliverance.",
            "rawIdeas": [
                  "Exodus 7–11: Hardening our hearts against the Lord brings spiritual destruction.",
                  "Exodus 12:1–14: The Passover lamb without blemish is a type of Jesus Christ, the Lamb of God.",
                  "Exodus 12:21–28: Faithfully following the Lord’s ordinances brings spiritual protection to families.",
                  "Exodus 13:3, 14–16: We must remember and teach our children the Lord’s mighty deliverance."
            ],
            "reflections": [
                  "How does partaking of the Sacrament each week relate to the ancient Passover ordinance? (Exodus 12:14)",
                  "How does the Savior’s atoning blood protect your household from the adversary’s attacks? (Exodus 12:13)",
                  "What traditions in your home help you \"remember this day\" and pass down your testimony? (Exodus 13:8)"
            ]
      },
    "16": {
            "reading": "Exodus 14–17",
            "theme": "April 13–19: “Stand Still, and See the Salvation of the Lord”",
            "intro": "Trapped between Pharaoh’s army and the Red Sea, Israel feared, but Moses urged them to “stand still, and see the salvation of the Lord.” God parted the sea, rained manna from heaven, and brought water from the rock, teaching Israel daily reliance upon Him.",
            "ideas": "1. Exodus 14:10–14: In moments of panic, we can find peace by trusting the Lord to fight our battles.\n2. Exodus 14:21–31: The Lord makes a way through seemingly impassable obstacles.\n3. Exodus 16:1–21: Daily manna reminds us to seek daily spiritual nourishment through Christ, the Bread of Life.\n4. Exodus 17:8–13: Sustaining our leaders’ hands invites the Lord’s power to prevail.",
            "rawIdeas": [
                  "Exodus 14:10–14: In moments of panic, we can find peace by trusting the Lord to fight our battles.",
                  "Exodus 14:21–31: The Lord makes a way through seemingly impassable obstacles.",
                  "Exodus 16:1–21: Daily manna reminds us to seek daily spiritual nourishment through Christ, the Bread of Life.",
                  "Exodus 17:8–13: Sustaining our leaders’ hands invites the Lord’s power to prevail."
            ],
            "reflections": [
                  "When facing situations where you see no way forward, how has the Lord parted the \"Red Sea\" for you? (Exodus 14:13)",
                  "How do you ensure you gather fresh spiritual \"manna\" every day? (Exodus 16:16)",
                  "How can you actively support and hold up the hands of your local and general church leaders? (Exodus 17:12)"
            ]
      },
    "17": {
            "reading": "Exodus 18–20",
            "theme": "April 20–26: “All That the Lord Hath Spoken We Will Do”",
            "intro": "Jethro taught Moses the vital principle of delegation to prevent burnout. At Mount Sinai, the Lord invited Israel to become a kingdom of priests and a holy nation, giving them the Ten Commandments as foundational laws of covenant discipleship.",
            "ideas": "1. Exodus 18:13–26: Counsel and delegation in church callings and family life bring strength and relief.\n2. Exodus 19:3–6: If we obey God’s voice and keep His covenant, we become a peculiar treasure unto Him.\n3. Exodus 20:1–17: The Ten Commandments teach us our duty to God and our duty to our fellow men.\n4. Exodus 20:8–11: Keeping the Sabbath day holy reflects our love for the Creator and Redeemer.",
            "rawIdeas": [
                  "Exodus 18:13–26: Counsel and delegation in church callings and family life bring strength and relief.",
                  "Exodus 19:3–6: If we obey God’s voice and keep His covenant, we become a peculiar treasure unto Him.",
                  "Exodus 20:1–17: The Ten Commandments teach us our duty to God and our duty to our fellow men.",
                  "Exodus 20:8–11: Keeping the Sabbath day holy reflects our love for the Creator and Redeemer."
            ],
            "reflections": [
                  "What can you do to keep God first in your life and avoid modern forms of idolatry? (Exodus 20:3–4)",
                  "How does keeping the Ten Commandments bring greater freedom and peace to your family? (Exodus 20:1–17)",
                  "How can leaders and parents effectively share responsibilities to avoid exhaustion? (Exodus 18:18)"
            ]
      },
    "18": {
            "reading": "Exodus 24; 31–34",
            "theme": "April 27–May 3: “The Lord, the Lord God, Merciful and Gracious”",
            "intro": "While Moses was on the mount receiving the law, Israel made a golden calf. Yet when Moses interceded, the Lord revealed His true character: merciful, gracious, long-suffering, and abundant in goodness and truth.",
            "ideas": "1. Exodus 24:3–8: Covenants are sealed by our sacred commitment to obey God’s word.\n2. Exodus 32:1–8: Worldly impatience and seeking visible idols quickly turns hearts away from God.\n3. Exodus 33:11–14: The Lord speaks with His servants as a man speaketh unto his friend.\n4. Exodus 34:5–7: Heavenly Father is merciful, forgiving iniquity, and keeping mercy for thousands.",
            "rawIdeas": [
                  "Exodus 24:3–8: Covenants are sealed by our sacred commitment to obey God’s word.",
                  "Exodus 32:1–8: Worldly impatience and seeking visible idols quickly turns hearts away from God.",
                  "Exodus 33:11–14: The Lord speaks with His servants as a man speaketh unto his friend.",
                  "Exodus 34:5–7: Heavenly Father is merciful, forgiving iniquity, and keeping mercy for thousands."
            ],
            "reflections": [
                  "How does understanding God’s merciful nature encourage you to return to Him when you fall short? (Exodus 34:6)",
                  "What modern \"golden calves\" distract people today from worshipping the true and living God? (Exodus 32:4)",
                  "How can you cultivate a friendship with God in your personal prayers? (Exodus 33:11)"
            ]
      },
    "19": {
            "reading": "Exodus 35–40; Leviticus 1; 16; 19",
            "theme": "May 4–10: “Holiness to the Lord”",
            "intro": "Israel willingly consecrated their talents and goods to build the tabernacle in the wilderness, so that the Lord might dwell among them. Through sacred sacrifices and the Day of Atonement, the law of Moses pointed to holiness through Jesus Christ.",
            "ideas": "1. Exodus 35:20–29: Giving with a willing heart allows the Lord’s work and temples to be built.\n2. Exodus 40:34–38: The glory of the Lord fills the temple when built according to His pattern.\n3. Leviticus 16: Day of Atonement sacrifices symbolize how Christ cleanses us from all unrighteousness.\n4. Leviticus 19:1–2, 18: “Ye shall be holy: for I the Lord your God am holy” — love thy neighbour as thyself.",
            "rawIdeas": [
                  "Exodus 35:20–29: Giving with a willing heart allows the Lord’s work and temples to be built.",
                  "Exodus 40:34–38: The glory of the Lord fills the temple when built according to His pattern.",
                  "Leviticus 16: Day of Atonement sacrifices symbolize how Christ cleanses us from all unrighteousness.",
                  "Leviticus 19:1–2, 18: “Ye shall be holy: for I the Lord your God am holy” — love thy neighbour as thyself."
            ],
            "reflections": [
                  "What offerings of time, talents, or means can you bring to the Lord with a willing heart? (Exodus 35:21)",
                  "How does temple worship bring the Lord’s presence into the center of your life? (Exodus 40:34)",
                  "What does it mean in your daily life to \"love thy neighbour as thyself\"? (Leviticus 19:18)"
            ]
      },
    "20": {
            "reading": "Numbers 11–14; 20–24",
            "theme": "May 11–17: “Rebel Not Ye against the Lord, Neither Fear”",
            "intro": "While ten spies brought back a fearful report of giants in Canaan, Joshua and Caleb had “another spirit” and trusted that the Lord would bring them into the promised land. When poisonous serpents bit the camp, looking upon the bronze serpent brought healing.",
            "ideas": "1. Numbers 11:1–6, 26–29: Murmuring leads to spiritual blindness, while desiring all people to have God’s Spirit brings joy.\n2. Numbers 13:26–33; 14:6–9: Caleb and Joshua’s faithful courage: “If the Lord delight in us, then he will bring us into this land.”\n3. Numbers 21:4–9: Looking to Jesus Christ brings healing and eternal life (see Alma 33:19–22).\n4. Numbers 22–24: Balaam learned that no earthly reward can overturn the word of God.",
            "rawIdeas": [
                  "Numbers 11:1–6, 26–29: Murmuring leads to spiritual blindness, while desiring all people to have God’s Spirit brings joy.",
                  "Numbers 13:26–33; 14:6–9: Caleb and Joshua’s faithful courage: “If the Lord delight in us, then he will bring us into this land.”",
                  "Numbers 21:4–9: Looking to Jesus Christ brings healing and eternal life (see Alma 33:19–22).",
                  "Numbers 22–24: Balaam learned that no earthly reward can overturn the word of God."
            ],
            "reflections": [
                  "How can you cultivate \"another spirit\" like Joshua and Caleb when facing intimidating worldly challenges? (Numbers 14:24)",
                  "How can you \"look and live\" by turning your eyes toward the Savior during times of difficulty? (Numbers 21:8)",
                  "What can you do to replace complaining and murmuring with genuine gratitude? (Numbers 11:1)"
            ]
      },
    "21": {
            "reading": "Deuteronomy 6–8; 15; 18; 29–30; 34",
            "theme": "May 18–24: “Beware Lest Thou Forget the Lord”",
            "intro": "Moses delivered his final sermons to Israel on the plains of Moab, pleading with them to love God with all their heart, soul, and might. He warned them that prosperity can lead to forgetfulness, and challenged them to choose life by loving the Lord.",
            "ideas": "1. Deuteronomy 6:4–9: Love the Lord with all thy heart, and teach His words diligently to your children.\n2. Deuteronomy 8:1–18: Beware that when you are prosperous, you do not forget the Lord who blessed you.\n3. Deuteronomy 18:15–18: The Lord promised to raise up a Prophet like unto Moses—Jesus Christ.\n4. Deuteronomy 30:15–20: “I have set before you life and death... therefore choose life.”",
            "rawIdeas": [
                  "Deuteronomy 6:4–9: Love the Lord with all thy heart, and teach His words diligently to your children.",
                  "Deuteronomy 8:1–18: Beware that when you are prosperous, you do not forget the Lord who blessed you.",
                  "Deuteronomy 18:15–18: The Lord promised to raise up a Prophet like unto Moses—Jesus Christ.",
                  "Deuteronomy 30:15–20: “I have set before you life and death... therefore choose life.”"
            ],
            "reflections": [
                  "How do you keep God’s commandments written upon your heart throughout a busy day? (Deuteronomy 6:6)",
                  "In times of abundance, what safeguards keep you humble and grateful to God? (Deuteronomy 8:17–18)",
                  "What daily decisions help you actively \"choose life\" and cling unto the Savior? (Deuteronomy 30:19–20)"
            ]
      },
    "22": {
            "reading": "Joshua 1–8; 23–24",
            "theme": "May 25–31: “Be Strong and of a Good Courage”",
            "intro": "Joshua took command of Israel with the divine mandate: “Be strong and of a good courage; be not afraid, neither be thou dismayed: for the Lord thy God is with thee.” Israel crossed the Jordan, conquered Jericho, and covenanted to serve the Lord.",
            "ideas": "1. Joshua 1:1–9: Meditating day and night on the scriptures brings prosperity and good courage.\n2. Joshua 3–4: Stepping in faith into the waters of Jordan invites the Lord to perform wonders.\n3. Joshua 6: The walls of Jericho fell through faith and strict obedience to the Lord’s directions.\n4. Joshua 24:14–15: “Choose you this day whom ye will serve; but as for me and my house, we will serve the Lord.”",
            "rawIdeas": [
                  "Joshua 1:1–9: Meditating day and night on the scriptures brings prosperity and good courage.",
                  "Joshua 3–4: Stepping in faith into the waters of Jordan invites the Lord to perform wonders.",
                  "Joshua 6: The walls of Jericho fell through faith and strict obedience to the Lord’s directions.",
                  "Joshua 24:14–15: “Choose you this day whom ye will serve; but as for me and my house, we will serve the Lord.”"
            ],
            "reflections": [
                  "When entering new seasons of leadership or change, how do you find courage in the Lord? (Joshua 1:9)",
                  "What \"Jordan rivers\" are you being asked to step into before the path becomes completely dry? (Joshua 3:13)",
                  "How does your family uphold Joshua’s declaration to serve the Lord? (Joshua 24:15)"
            ]
      },
    "23": {
            "reading": "Judges 2–4; 6–8; 13–16",
            "theme": "June 1–7: “The Lord Raised Up a Deliverer”",
            "intro": "During the era of the Judges, Israel cycled through apostasy, oppression, repentance, and deliverance. The Lord raised up Deborah, Gideon, and Samson, demonstrating that God can deliver through the few and the humble.",
            "ideas": "1. Judges 2:10–19: The dangerous cycle of forgetting the Lord and the need for continual discipleship.\n2. Judges 4:4–14: Deborah’s faithful leadership inspired Barak and brought deliverance to Israel.\n3. Judges 6–7: Gideon’s army of 300 proved that the Lord saves by His power, not by worldly numbers.\n4. Judges 16: Samson lost his strength when he compromised his sacred Nazarite covenants.",
            "rawIdeas": [
                  "Judges 2:10–19: The dangerous cycle of forgetting the Lord and the need for continual discipleship.",
                  "Judges 4:4–14: Deborah’s faithful leadership inspired Barak and brought deliverance to Israel.",
                  "Judges 6–7: Gideon’s army of 300 proved that the Lord saves by His power, not by worldly numbers.",
                  "Judges 16: Samson lost his strength when he compromised his sacred Nazarite covenants."
            ],
            "reflections": [
                  "How can you prevent the \"cycle of apostasy\" in your own spiritual journey? (Judges 2:10)",
                  "How has the Lord shown you that with His help, a small or humble effort can achieve great things? (Judges 7:7)",
                  "How do you protect the sacred covenants that give you spiritual strength? (Judges 16:20)"
            ]
      },
    "24": {
            "reading": "Ruth; 1 Samuel 1–3",
            "theme": "June 8–14: “My Heart Rejoiceth in the Lord”",
            "intro": "Ruth showed extraordinary loyalty to Naomi and the God of Israel, declaring, “Thy people shall be my people, and thy God my God.” Hannah poured out her soul in prayer for a son, dedicating Samuel to the temple, where the child learned to hear the Lord’s voice.",
            "ideas": "1. Ruth 1–4: Lovingkindness and covenant loyalty bring redemption and ancestral blessings in Christ’s lineage.\n2. 1 Samuel 1:9–28: Pouring out our heart to the Lord in sorrow turns tears into praise.\n3. 1 Samuel 2:1–10: Hannah’s song of rejoicing praises God who raises the poor and exalts the humble.\n4. 1 Samuel 3:1–10: Learning to recognize and respond to the voice of God: “Speak, Lord; for thy servant heareth.”",
            "rawIdeas": [
                  "Ruth 1–4: Lovingkindness and covenant loyalty bring redemption and ancestral blessings in Christ’s lineage.",
                  "1 Samuel 1:9–28: Pouring out our heart to the Lord in sorrow turns tears into praise.",
                  "1 Samuel 2:1–10: Hannah’s song of rejoicing praises God who raises the poor and exalts the humble.",
                  "1 Samuel 3:1–10: Learning to recognize and respond to the voice of God: “Speak, Lord; for thy servant heareth.”"
            ],
            "reflections": [
                  "How can you show covenant loyalty and Christlike devotion to your family and friends? (Ruth 1:16)",
                  "How has sincere, tearful prayer helped you give your burdens to the Lord as Hannah did? (1 Samuel 1:15)",
                  "What practices help you hear and obey the promptings of the Holy Ghost? (1 Samuel 3:9)"
            ]
      },
    "25": {
            "reading": "1 Samuel 8–10; 13; 15–18",
            "theme": "June 15–21: “The Lord Looketh on the Heart”",
            "intro": "Israel demanded an earthly king, and Saul began well but fell through pride and partial obedience. When Samuel anointed the young shepherd David, the Lord revealed His eternal metric: man looketh on the outward appearance, but the Lord looketh on the heart.",
            "ideas": "1. 1 Samuel 15:22: “To obey is better than sacrifice, and to hearken than the fat of rams.”\n2. 1 Samuel 16:1–13: The Lord chooses and prepares His servants according to their inner integrity.\n3. 1 Samuel 17:32–51: David faced Goliath with courage, trusting not in armor, but in the name of the Lord of Hosts.\n4. 1 Samuel 18:1–4: Jonathan and David’s pure friendship was bonded in covenant love.",
            "rawIdeas": [
                  "1 Samuel 15:22: “To obey is better than sacrifice, and to hearken than the fat of rams.”",
                  "1 Samuel 16:1–13: The Lord chooses and prepares His servants according to their inner integrity.",
                  "1 Samuel 17:32–51: David faced Goliath with courage, trusting not in armor, but in the name of the Lord of Hosts.",
                  "1 Samuel 18:1–4: Jonathan and David’s pure friendship was bonded in covenant love."
            ],
            "reflections": [
                  "How can you focus more on cultivating inner purity rather than seeking worldly recognition? (1 Samuel 16:7)",
                  "What \"Goliaths\" are challenging your faith today, and how do you confront them in the name of the Lord? (1 Samuel 17:45)",
                  "How does complete obedience differ from convenient or partial obedience? (1 Samuel 15:22)"
            ]
      },
    "26": {
            "reading": "2 Samuel 5–7; 11–12; 1 Kings 3; 8; 11",
            "theme": "June 22–28: “Thy Kingdom Shall Be Established for Ever”",
            "intro": "David unified Israel and brought the ark to Jerusalem, but his tragic fall with Bathsheba brought lifelong sorrow. Solomon prayed for an understanding heart to judge God’s people and built the magnificent temple in Jerusalem.",
            "ideas": "1. 2 Samuel 7:1–16: The Lord’s covenant with David points to Jesus Christ, the eternal King.\n2. 2 Samuel 11–12: The dangerous trap of idle lingering where temptation resides leads to devastating sins.\n3. 1 Kings 3:5–14: Seeking wisdom and an understanding heart to bless others pleases the Lord.\n4. 1 Kings 8:22–53: Solomon’s dedicatory prayer shows how the temple connects heaven and earth.",
            "rawIdeas": [
                  "2 Samuel 7:1–16: The Lord’s covenant with David points to Jesus Christ, the eternal King.",
                  "2 Samuel 11–12: The dangerous trap of idle lingering where temptation resides leads to devastating sins.",
                  "1 Kings 3:5–14: Seeking wisdom and an understanding heart to bless others pleases the Lord.",
                  "1 Kings 8:22–53: Solomon’s dedicatory prayer shows how the temple connects heaven and earth."
            ],
            "reflections": [
                  "What boundaries can you establish to protect yourself from compromising situations? (2 Samuel 11:1–2)",
                  "If the Lord asked what gift you desire most, what would you ask for to bless others? (1 Kings 3:9)",
                  "How does regular temple worship keep your heart centered on the Lord’s kingdom? (1 Kings 8:29)"
            ]
      },
    "27": {
            "reading": "1 Kings 17–19",
            "theme": "June 29–July 5: “If the Lord Be God, Follow Him”",
            "intro": "During a time of severe drought and Baal worship, Elijah was sustained by the widow of Zarephath. On Mount Carmel, Elijah challenged the priests of Baal, and later at Mount Horeb, he learned that the Lord speaks not in the wind or earthquake, but in a still small voice.",
            "ideas": "1. 1 Kings 17:8–24: Putting the Lord first in our offerings brings spiritual and physical sustenance.\n2. 1 Kings 18:21: “How long halt ye between two opinions? if the Lord be God, follow him.”\n3. 1 Kings 18:36–39: The fire of the Lord consumes the sacrifice, confirming the true and living God.\n4. 1 Kings 19:11–13: The Holy Ghost speaks to us through a still, small voice.",
            "rawIdeas": [
                  "1 Kings 17:8–24: Putting the Lord first in our offerings brings spiritual and physical sustenance.",
                  "1 Kings 18:21: “How long halt ye between two opinions? if the Lord be God, follow him.”",
                  "1 Kings 18:36–39: The fire of the Lord consumes the sacrifice, confirming the true and living God.",
                  "1 Kings 19:11–13: The Holy Ghost speaks to us through a still, small voice."
            ],
            "reflections": [
                  "How has trusting the Lord with your tithes and offerings blessed your family during lean times? (1 Kings 17:13–15)",
                  "Where in your life are you being called to make a full, undivided commitment to Christ? (1 Kings 18:21)",
                  "How do you quiet worldly noise to hear the whisper of the \"still small voice\"? (1 Kings 19:12)"
            ]
      },
    "28": {
            "reading": "2 Kings 2–7",
            "theme": "July 6–12: “There Is a Prophet in Israel”",
            "intro": "Elijah was taken up into heaven, and Elisha received a double portion of his spirit. Elisha healed the bitter waters, multiplied the widow’s oil, raised the Shunammite’s son, and taught Naaman that simple acts of obedience bring miraculous healing.",
            "ideas": "1. 2 Kings 2:9–15: Seeking a double portion of the Spirit prepares us to fulfill our stewardships.\n2. 2 Kings 4:1–7: The Lord multiplies our small capacities when we bring all we have to Him.\n3. 2 Kings 5:1–14: Washing in the Jordan: Simple acts of obedience bring mighty spiritual healing.\n4. 2 Kings 6:15–17: “Fear not: for they that be with us are more than they that be with them.”",
            "rawIdeas": [
                  "2 Kings 2:9–15: Seeking a double portion of the Spirit prepares us to fulfill our stewardships.",
                  "2 Kings 4:1–7: The Lord multiplies our small capacities when we bring all we have to Him.",
                  "2 Kings 5:1–14: Washing in the Jordan: Simple acts of obedience bring mighty spiritual healing.",
                  "2 Kings 6:15–17: “Fear not: for they that be with us are more than they that be with them.”"
            ],
            "reflections": [
                  "How can simple, daily spiritual habits (prayer, scripture study) bring great healing to your soul? (2 Kings 5:13)",
                  "When feeling outnumbered by worldly influences, how does knowing angels surround you bring peace? (2 Kings 6:16)",
                  "How can you show faith that the Lord will multiply your humble resources? (2 Kings 4:2)"
            ]
      },
    "29": {
            "reading": "2 Kings 17–25",
            "theme": "July 13–19: “He Trusted in the Lord God of Israel”",
            "intro": "The northern kingdom of Israel fell into captivity due to idolatry, while righteous kings Hezekiah and Josiah led spiritual renewals in Judah. When Assyria threatened Jerusalem, Hezekiah spread the enemy’s letter before the Lord in the temple and was delivered.",
            "ideas": "1. 2 Kings 17:7–23: Rationalizing disobedience and following worldly trends leads to spiritual bondage.\n2. 2 Kings 18:5–7: Hezekiah trusted in the Lord and cleaved unto Him, and the Lord prospered him.\n3. 2 Kings 19:14–19: Taking our anxieties and fears into the temple brings divine deliverance.\n4. 2 Kings 22–23: Josiah rediscovered the lost book of the law and led the people in renewing their covenants.",
            "rawIdeas": [
                  "2 Kings 17:7–23: Rationalizing disobedience and following worldly trends leads to spiritual bondage.",
                  "2 Kings 18:5–7: Hezekiah trusted in the Lord and cleaved unto Him, and the Lord prospered him.",
                  "2 Kings 19:14–19: Taking our anxieties and fears into the temple brings divine deliverance.",
                  "2 Kings 22–23: Josiah rediscovered the lost book of the law and led the people in renewing their covenants."
            ],
            "reflections": [
                  "How do you take your deepest worries directly to Heavenly Father in prayer and temple worship? (2 Kings 19:14)",
                  "How has reading and rediscovering the scriptures renewed your desire to keep God’s covenants? (2 Kings 23:2–3)",
                  "What can you do to \"cleave unto the Lord\" when societal standards are shifting? (2 Kings 18:6)"
            ]
      },
    "30": {
            "reading": "2 Chronicles 20; 26; 29–30; 32; 34",
            "theme": "July 20–26: “The Lord Is with You, While Ye Be with Him”",
            "intro": "When facing immense armies, King Jehoshaphat proclaimed a fast and declared: “We have no might against this great company; neither know we what to do: but our eyes are upon thee.” The chronicles emphasize that the battle is not ours, but God’s.",
            "ideas": "1. 2 Chronicles 20:1–12: “Our eyes are upon thee” — turning our gaze toward God when overwhelmed.\n2. 2 Chronicles 20:15–17: “The battle is not yours, but God’s” — standing still to see the Lord’s deliverance.\n3. 2 Chronicles 20:20: “Believe in the Lord your God, so shall ye be established; believe his prophets, so shall ye prosper.”\n4. 2 Chronicles 30:6–9: Returning to the Lord with full purpose of heart brings His tender mercy.",
            "rawIdeas": [
                  "2 Chronicles 20:1–12: “Our eyes are upon thee” — turning our gaze toward God when overwhelmed.",
                  "2 Chronicles 20:15–17: “The battle is not yours, but God’s” — standing still to see the Lord’s deliverance.",
                  "2 Chronicles 20:20: “Believe in the Lord your God, so shall ye be established; believe his prophets, so shall ye prosper.”",
                  "2 Chronicles 30:6–9: Returning to the Lord with full purpose of heart brings His tender mercy."
            ],
            "reflections": [
                  "When you do not know what to do in complex trials, how does keeping your eyes upon God bring peace? (2 Chronicles 20:12)",
                  "How does trusting the words of living prophets bring spiritual prosperity to your home? (2 Chronicles 20:20)",
                  "How has the Lord fought battles for you when you placed your faith entirely in Him? (2 Chronicles 20:15)"
            ]
      },
    "31": {
            "reading": "Ezra 1; 3–7; Nehemiah 2; 4–6; 8",
            "theme": "July 27–August 2: “I Am Doing a Great Work”",
            "intro": "After years in Babylonian captivity, the Jews were permitted to return to Jerusalem and rebuild the temple and city walls. Despite facing intense opposition and mockery from enemies, they united and declared with courage, “I am doing a great work, so that I cannot come down.”",
            "ideas": "1. Ezra 1; 3: The Lord inspires leaders and individuals to restore His holy house and true worship.\n2. Nehemiah 2:17–20; 4; 6: When doing the Lord’s work, we must not be distracted or discouraged by opposition.\n3. Nehemiah 8: Reading and understanding the scriptures brings spiritual renewal and profound joy.\n4. Ezra 7:10: Preparing our hearts to seek the law of the Lord enables us to teach and bless others.",
            "rawIdeas": [
                  "Ezra 1; 3: The Lord inspires leaders and individuals to restore His holy house and true worship.",
                  "Nehemiah 2:17–20; 4; 6: When doing the Lord’s work, we must not be distracted or discouraged by opposition.",
                  "Nehemiah 8: Reading and understanding the scriptures brings spiritual renewal and profound joy.",
                  "Ezra 7:10: Preparing our hearts to seek the law of the Lord enables us to teach and bless others."
            ],
            "reflections": [
                  "What distractions or opposition are trying to pull you away from your \"great work\" of discipleship, and how can you stand firm? (Nehemiah 6:3)",
                  "How has gathering to study the scriptures brought greater joy and unity into your home? (Nehemiah 8:8–12)",
                  "In what ways can you actively contribute to building up the Lord’s kingdom in your ward or branch? (Ezra 3:10–11)"
            ]
      },
    "32": {
            "reading": "Esther",
            "theme": "August 3–9: “Thou Art Come to the Kingdom for Such a Time as This”",
            "intro": "The story of Queen Esther demonstrates that the Lord places His faithful children in specific places and times to accomplish His purposes. Through fasting, courage, and faith in God, Esther risked her life to save her people from destruction.",
            "ideas": "1. Esther 3; 4:10–17: The Lord places us in circumstances where we can be instruments of deliverance and righteousness.\n2. Esther 4:15–16: Fasting, prayer, and faith invite the Lord’s power and protection in moments of trial.\n3. Esther 5; 7; 8: Standing up for truth with wisdom and humility can change hearts and bless generations.\n4. Esther 4:14: God’s deliverance will always prevail as we do our part with valiant courage.",
            "rawIdeas": [
                  "Esther 3; 4:10–17: The Lord places us in circumstances where we can be instruments of deliverance and righteousness.",
                  "Esther 4:15–16: Fasting, prayer, and faith invite the Lord’s power and protection in moments of trial.",
                  "Esther 5; 7; 8: Standing up for truth with wisdom and humility can change hearts and bless generations.",
                  "Esther 4:14: God’s deliverance will always prevail as we do our part with valiant courage."
            ],
            "reflections": [
                  "For what divine purposes might the Lord have brought you to your current family, calling, or community \"for such a time as this\"? (Esther 4:14)",
                  "How has united fasting and prayer strengthened you when facing intimidating decisions? (Esther 4:16)",
                  "What gives you courage to stand for your standards when it is unpopular? (Esther 7:3–4)"
            ]
      },
    "33": {
            "reading": "Job 1–3; 12–14; 19; 21–24; 38–40; 42",
            "theme": "August 10–16: “Yet Will I Trust in Him”",
            "intro": "Job was a righteous man who suffered unimaginable losses of family, health, and wealth. Despite deep grief and confusing questions, Job anchored his soul to the eternal truth that his Redeemer lives and that trials in mortality do not mean God has abandoned us.",
            "ideas": "1. Job 1:20–22; 2:9–10: Righteousness does not guarantee a life free of sorrow, but faith sustains us in grief.\n2. Job 13:15; 19:25–27: “I know that my Redeemer liveth” — our testimony of Jesus Christ transcends mortal pain.\n3. Job 38; 40; 42: God’s perspective and eternal wisdom surpass our limited mortal understanding.\n4. Job 42:10–12: As we remain faithful and pray for others during our trials, the Lord brings peace and restoration.",
            "rawIdeas": [
                  "Job 1:20–22; 2:9–10: Righteousness does not guarantee a life free of sorrow, but faith sustains us in grief.",
                  "Job 13:15; 19:25–27: “I know that my Redeemer liveth” — our testimony of Jesus Christ transcends mortal pain.",
                  "Job 38; 40; 42: God’s perspective and eternal wisdom surpass our limited mortal understanding.",
                  "Job 42:10–12: As we remain faithful and pray for others during our trials, the Lord brings peace and restoration."
            ],
            "reflections": [
                  "How has your testimony that your Redeemer lives provided comfort when answers to difficult questions are not immediate? (Job 19:25)",
                  "What practices help you maintain faith and trust in Heavenly Father during sudden or painful adversity? (Job 13:15)",
                  "How does contemplating God’s majesty and creation help you put personal challenges in perspective? (Job 38:4–7)"
            ]
      },
    "34": {
            "reading": "Psalms 1–2; 8; 19–33; 40; 46",
            "theme": "August 17–23: “The Lord Is My Shepherd”",
            "intro": "The early Psalms are songs of worship, confidence, and reverence for the Lord as our Shepherd, Rock, and Refuge. Through their poetic expressions, we learn that meditating upon God’s law and trusting in His mercy brings enduring peace even amidst worldly turbulence.",
            "ideas": "1. Psalm 1; 19: Delighting in and meditating on the word of the Lord brings spiritual vitality and strength.\n2. Psalm 23: The Lord is our loving Shepherd who restores our soul and leads us through the valley of the shadow of death.\n3. Psalm 24: Having clean hands and a pure heart prepares us to enter the presence of the Lord and His holy house.\n4. Psalm 46: “Be still, and know that I am God” — finding quiet refuge in the Lord amidst life’s storms.",
            "rawIdeas": [
                  "Psalm 1; 19: Delighting in and meditating on the word of the Lord brings spiritual vitality and strength.",
                  "Psalm 23: The Lord is our loving Shepherd who restores our soul and leads us through the valley of the shadow of death.",
                  "Psalm 24: Having clean hands and a pure heart prepares us to enter the presence of the Lord and His holy house.",
                  "Psalm 46: “Be still, and know that I am God” — finding quiet refuge in the Lord amidst life’s storms."
            ],
            "reflections": [
                  "In what ways has the Good Shepherd guided, restored, or comforted you during difficult times in your life? (Psalm 23:1–4)",
                  "What daily habits help you cultivate \"clean hands and a pure heart\" as you worship in the Lord's temple? (Psalm 24:3–4)",
                  "How do you create sacred moments of stillness to hear the voice of the Lord? (Psalm 46:10)"
            ]
      },
    "35": {
            "reading": "Psalms 49–51; 61–66; 69–72; 77–78; 85–86",
            "theme": "August 24–30: “I Will Declare What He Hath Done for My Soul”",
            "intro": "The writers of the Psalms openly expressed raw human emotions, ranging from deep despair and abandonment to powerful praise and gratitude. Ultimately, their poetry demonstrates that having faith does not eliminate personal struggles, but rather provides a clear blueprint for where to turn for comfort and forgiveness.",
            "ideas": "1. Psalms 49; 62:5–12: Redemption comes only through Jesus Christ.\n2. Psalms 51; 85–86: Because of the Savior’s mercy, I can be forgiven.\n3. Psalms 51:13–15; 66:5–20; 71:15–24: My testimony of Jesus Christ can help others come unto Him.\n4. Psalms 63; 69; 77–78: The Lord will help me in my time of need.",
            "rawIdeas": [
                  "Psalms 49; 62:5–12: Redemption comes only through Jesus Christ.",
                  "Psalms 51; 85–86: Because of the Savior’s mercy, I can be forgiven.",
                  "Psalms 51:13–15; 66:5–20; 71:15–24: My testimony of Jesus Christ can help others come unto Him.",
                  "Psalms 63; 69; 77–78: The Lord will help me in my time of need."
            ],
            "reflections": [
                  "How has crying unto the Lord in humility helped you find peace and forgiveness through the Savior’s mercy? (Psalm 51)",
                  "In what ways has remembering the works of the Lord in your past strengthened your trust in Him during present trials? (Psalm 77:11)",
                  "What has the Savior done for your soul that you feel inspired to declare and share with others? (Psalm 66:16)"
            ]
      },
    "36": {
            "reading": "Psalms 102–103; 110; 116–119; 127–128; 135–139; 146–150",
            "theme": "August 31–September 6: “Let Every Thing That Hath Breath Praise the Lord”",
            "intro": "These concluding Psalms are filled with vibrant expressions of praise, thanksgiving, and gratitude for God’s intimate awareness of our lives. They celebrate how God’s word serves as a lamp unto our feet and how His tender mercies are over all His creations.",
            "ideas": "1. Psalm 103: Remembering all the Lord’s benefits, forgiveness, and lovingkindness fills our hearts with gratitude.\n2. Psalm 119: God’s word and commandments are a lamp unto our feet and a light unto our path.\n3. Psalm 127: “Except the Lord build the house, they labour in vain” — putting Christ at the center of family life.\n4. Psalm 139: Heavenly Father knows us intimately and loves us completely wherever we go.",
            "rawIdeas": [
                  "Psalm 103: Remembering all the Lord’s benefits, forgiveness, and lovingkindness fills our hearts with gratitude.",
                  "Psalm 119: God’s word and commandments are a lamp unto our feet and a light unto our path.",
                  "Psalm 127: “Except the Lord build the house, they labour in vain” — putting Christ at the center of family life.",
                  "Psalm 139: Heavenly Father knows us intimately and loves us completely wherever we go."
            ],
            "reflections": [
                  "How has scripture study functioned as a \"lamp unto your feet\" when making important decisions? (Psalm 119:105)",
                  "What does it mean to you that the Lord knows your thoughts and is acquainted with all your ways? (Psalm 139:1–4)",
                  "What blessings of the Lord are you most inspired to praise Him for this week? (Psalm 103:1–5)"
            ]
      },
    "37": {
            "reading": "Proverbs 1–4; 15–16; 22; 31; Ecclesiastes 1–3; 11–12",
            "theme": "September 7–13: “Trust in the Lord with All Thine Heart”",
            "intro": "Proverbs and Ecclesiastes offer practical wisdom for living a godly and meaningful life. They teach that true wisdom begins with revering the Lord and choosing righteousness over the fleeting pursuits of worldly gain.",
            "ideas": "1. Proverbs 3:5–6: Trust in the Lord with all thine heart, and lean not unto thine own understanding.\n2. Proverbs 15:1; 16:32: A soft answer turneth away wrath, and controlling our spirit brings peace.\n3. Proverbs 22:6: Train up a child in the way he should go, and when he is old, he will not depart from it.\n4. Ecclesiastes 3:1–8; 12:13–14: There is a season for every purpose under heaven; fear God and keep His commandments.",
            "rawIdeas": [
                  "Proverbs 3:5–6: Trust in the Lord with all thine heart, and lean not unto thine own understanding.",
                  "Proverbs 15:1; 16:32: A soft answer turneth away wrath, and controlling our spirit brings peace.",
                  "Proverbs 22:6: Train up a child in the way he should go, and when he is old, he will not depart from it.",
                  "Ecclesiastes 3:1–8; 12:13–14: There is a season for every purpose under heaven; fear God and keep His commandments."
            ],
            "reflections": [
                  "How has trusting the Lord instead of your own understanding directed your paths? (Proverbs 3:5–6)",
                  "How can responding with a \"soft answer\" de-escalate tension in your family or work environment? (Proverbs 15:1)",
                  "What eternal priorities should guide your daily use of time in this season of your life? (Ecclesiastes 3:1)"
            ]
      },
    "38": {
            "reading": "Isaiah 1–12",
            "theme": "September 14–20: “God Is My Salvation”",
            "intro": "The prophet Isaiah called ancient Israel to repentance with vivid, urgent imagery, while testifying of the Redeemer. He taught that even when we feel spiritually weary or burdened by sin, Jesus Christ offers profound cleansing: \"though your sins be as scarlet, they shall be as white as snow.\"",
            "ideas": "1. Isaiah 1:16–18: Through Jesus Christ, I can be forgiven and cleansed from sin.\n2. Isaiah 2:1–5: The temple is the mountain of the Lord where He teaches us His ways.\n3. Isaiah 6:1–8: When called by God, I can respond with faith: “Here am I; send me.”\n4. Isaiah 7:14; 9:6–7: Jesus Christ is Emmanuel, the Prince of Peace and eternal Counselor.",
            "rawIdeas": [
                  "Isaiah 1:16–18: Through Jesus Christ, I can be forgiven and cleansed from sin.",
                  "Isaiah 2:1–5: The temple is the mountain of the Lord where He teaches us His ways.",
                  "Isaiah 6:1–8: When called by God, I can respond with faith: “Here am I; send me.”",
                  "Isaiah 7:14; 9:6–7: Jesus Christ is Emmanuel, the Prince of Peace and eternal Counselor."
            ],
            "reflections": [
                  "How does the Savior’s promise to make scarlet sins \"white as snow\" give you hope and courage to repent daily? (Isaiah 1:18)",
                  "How does worship in the temple help you walk in the paths of the Lord during challenging times? (Isaiah 2:3)",
                  "When the Lord extends callings or opportunities to minister, how can you respond with Isaiah's faith: \"Here am I; send me\"? (Isaiah 6:8)"
            ]
      },
    "39": {
            "reading": "Isaiah 13–14; 24–30; 35",
            "theme": "September 21–27: “A Marvelous Work and a Wonder”",
            "intro": "Isaiah foresaw the apostasy and confusion of the world, but also the glorious Restoration of the gospel in the latter days. The Lord promised to perform a marvelous work and a wonder, bringing forth sacred scripture from the dust.",
            "ideas": "1. Isaiah 25:8–9: He will swallow up death in victory, and wipe away tears from off all faces.\n2. Isaiah 28:16: Jesus Christ is our sure foundation, a precious corner stone.\n3. Isaiah 29:13–14, 18–19: The Book of Mormon and Restoration of the gospel is a marvelous work and a wonder.\n4. Isaiah 35:3–10: The ransomed of the Lord shall return with songs and everlasting joy.",
            "rawIdeas": [
                  "Isaiah 25:8–9: He will swallow up death in victory, and wipe away tears from off all faces.",
                  "Isaiah 28:16: Jesus Christ is our sure foundation, a precious corner stone.",
                  "Isaiah 29:13–14, 18–19: The Book of Mormon and Restoration of the gospel is a marvelous work and a wonder.",
                  "Isaiah 35:3–10: The ransomed of the Lord shall return with songs and everlasting joy."
            ],
            "reflections": [
                  "How is the Restoration of the gospel a \"marvelous work and a wonder\" in your personal life? (Isaiah 29:14)",
                  "How can you build your daily spiritual foundation upon the sure cornerstone of Jesus Christ? (Isaiah 28:16)",
                  "What brings you comfort knowing the Savior will one day wipe away all tears? (Isaiah 25:8)"
            ]
      },
    "40": {
            "reading": "Isaiah 40–49",
            "theme": "September 28–October 4: “Comfort Ye My People”",
            "intro": "Isaiah declared words of tender comfort to Israel in exile, reminding them of God’s supreme power as Creator and His everlasting covenant of love. The Lord promises to strengthen, help, and uphold us with the right hand of His righteousness.",
            "ideas": "1. Isaiah 40:28–31: They that wait upon the Lord shall renew their strength and mount up with wings as eagles.\n2. Isaiah 41:10–13: “Fear thou not; for I am with thee... I will strengthen thee; yea, I will help thee.”\n3. Isaiah 43:1–7: “When thou passest through the waters, I will be with thee.”\n4. Isaiah 49:14–16: The Savior has graven us upon the palms of His hands and will never forget us.",
            "rawIdeas": [
                  "Isaiah 40:28–31: They that wait upon the Lord shall renew their strength and mount up with wings as eagles.",
                  "Isaiah 41:10–13: “Fear thou not; for I am with thee... I will strengthen thee; yea, I will help thee.”",
                  "Isaiah 43:1–7: “When thou passest through the waters, I will be with thee.”",
                  "Isaiah 49:14–16: The Savior has graven us upon the palms of His hands and will never forget us."
            ],
            "reflections": [
                  "How has waiting upon the Lord renewed your spiritual and emotional strength during fatigue? (Isaiah 40:31)",
                  "What does it mean to you that the Savior has engraved you upon the palms of His hands? (Isaiah 49:16)",
                  "How can you share words of comfort and encouragement with someone who feels forgotten? (Isaiah 40:1)"
            ]
      },
    "41": {
            "reading": "Isaiah 50–57",
            "theme": "October 5–11: “He Hath Borne Our Griefs, and Carried Our Sorrows”",
            "intro": "Isaiah 53 contains one of the most sublime prophecies of the Savior’s Atonement in all of scripture. Isaiah foresaw the Messiah wounded for our transgressions and bruised for our iniquities, through whose stripes we are healed.",
            "ideas": "1. Isaiah 53:3–5: Jesus Christ was wounded for our transgressions, and with His stripes we are healed.\n2. Isaiah 54:10: Though mountains depart, God’s kindness and covenant of peace will not be removed.\n3. Isaiah 55:1–3, 8–9: God’s ways and thoughts are higher than our ways; come unto Him and drink freely.\n4. Isaiah 58:6–12: True fasting looses the bands of wickedness, undoes heavy burdens, and blesses the poor.",
            "rawIdeas": [
                  "Isaiah 53:3–5: Jesus Christ was wounded for our transgressions, and with His stripes we are healed.",
                  "Isaiah 54:10: Though mountains depart, God’s kindness and covenant of peace will not be removed.",
                  "Isaiah 55:1–3, 8–9: God’s ways and thoughts are higher than our ways; come unto Him and drink freely.",
                  "Isaiah 58:6–12: True fasting looses the bands of wickedness, undoes heavy burdens, and blesses the poor."
            ],
            "reflections": [
                  "How does meditating on Isaiah 53 deepen your reverence when partaking of the sacrament? (Isaiah 53:5)",
                  "How does the truth that God’s ways are higher than mortal ways bring you peace during unanswered questions? (Isaiah 55:8–9)",
                  "What can you do to make your fasts more spiritually powerful and focused on blessing others? (Isaiah 58:6–7)"
            ]
      },
    "42": {
            "reading": "Isaiah 58–66",
            "theme": "October 12–18: “The Redeemer Shall Come to Zion”",
            "intro": "Isaiah taught the true spirit of the Sabbath and fasting, promising that delighting in the holy day brings the abundance of the earth. He prophesied of Christ’s mission to bind up the brokenhearted and proclaim liberty to the captives.",
            "ideas": "1. Isaiah 58:13–14: Calling the Sabbath a delight brings spiritual joy and the blessings of the Lord.\n2. Isaiah 61:1–3: The Spirit of the Lord is upon the Savior to give beauty for ashes and the oil of joy for mourning.\n3. Isaiah 62:1–5: The Lord rejoices over His covenant people as a bridegroom rejoices over the bride.\n4. Isaiah 65:17–25: Prophecies of the Millennium when righteousness, peace, and joy will fill the earth.",
            "rawIdeas": [
                  "Isaiah 58:13–14: Calling the Sabbath a delight brings spiritual joy and the blessings of the Lord.",
                  "Isaiah 61:1–3: The Spirit of the Lord is upon the Savior to give beauty for ashes and the oil of joy for mourning.",
                  "Isaiah 62:1–5: The Lord rejoices over His covenant people as a bridegroom rejoices over the bride.",
                  "Isaiah 65:17–25: Prophecies of the Millennium when righteousness, peace, and joy will fill the earth."
            ],
            "reflections": [
                  "How can you make the Sabbath a genuine \"delight\" in your home? (Isaiah 58:13)",
                  "How has the Savior given you \"beauty for ashes\" and joy in place of mourning? (Isaiah 61:3)",
                  "What can you do today to help build Zion in anticipation of the Millennium? (Isaiah 62:10)"
            ]
      },
    "43": {
            "reading": "Jeremiah 1–3; 7; 16–18; 20",
            "theme": "October 19–25: “Before I Formed Thee in the Belly I Knew Thee”",
            "intro": "Jeremiah was foreordained before birth to be a prophet to the nations. Despite feeling young and facing intense rejection, Jeremiah boldly warned Jerusalem, comparing the Lord’s word in his heart to a burning fire shut up in his bones.",
            "ideas": "1. Jeremiah 1:4–9: The Lord knew us before we were born and qualifies us for our mortal stewardships.\n2. Jeremiah 2:13: Forsaking the fountain of living waters to hew out broken cisterns brings spiritual thirst.\n3. Jeremiah 16:14–16: Gathering Israel in the last days is even greater than the deliverance from Egypt.\n4. Jeremiah 20:9: God’s word was in Jeremiah’s heart as a burning fire that could not be contained.",
            "rawIdeas": [
                  "Jeremiah 1:4–9: The Lord knew us before we were born and qualifies us for our mortal stewardships.",
                  "Jeremiah 2:13: Forsaking the fountain of living waters to hew out broken cisterns brings spiritual thirst.",
                  "Jeremiah 16:14–16: Gathering Israel in the last days is even greater than the deliverance from Egypt.",
                  "Jeremiah 20:9: God’s word was in Jeremiah’s heart as a burning fire that could not be contained."
            ],
            "reflections": [
                  "How does knowing you were known and loved by God before birth give you purpose? (Jeremiah 1:5)",
                  "What \"broken cisterns\" of worldly satisfaction are people tempted by, and how do you drink from living water? (Jeremiah 2:13)",
                  "How can you participate as a \"fisher\" or \"hunter\" in gathering Israel today? (Jeremiah 16:16)"
            ]
      },
    "44": {
            "reading": "Jeremiah 30–33; 36–38; 45; Lamentations 1; 3",
            "theme": "October 26–November 1: “I Will Write It in Their Hearts”",
            "intro": "Even amidst the destruction of Jerusalem, Jeremiah prophesied of the new and everlasting covenant where God’s law would be written directly into the hearts of His people. In Lamentations, he declared: “His compassions fail not. They are new every morning.”",
            "ideas": "1. Jeremiah 31:31–34: The new covenant: “I will put my law in their inward parts, and write it in their hearts.”\n2. Jeremiah 33:3: “Call unto me, and I will answer thee, and shew thee great and mighty things.”\n3. Lamentations 3:22–26: The Lord’s mercies are new every morning; great is His faithfulness.\n4. Jeremiah 38:1–13: Ebed-melech showed courage and kindness in rescuing Jeremiah from the dungeon.",
            "rawIdeas": [
                  "Jeremiah 31:31–34: The new covenant: “I will put my law in their inward parts, and write it in their hearts.”",
                  "Jeremiah 33:3: “Call unto me, and I will answer thee, and shew thee great and mighty things.”",
                  "Lamentations 3:22–26: The Lord’s mercies are new every morning; great is His faithfulness.",
                  "Jeremiah 38:1–13: Ebed-melech showed courage and kindness in rescuing Jeremiah from the dungeon."
            ],
            "reflections": [
                  "How does having the gospel written in your heart differ from merely following outward rules? (Jeremiah 31:33)",
                  "How does the truth that God’s mercies are \"new every morning\" give you a fresh start each day? (Lamentations 3:23)",
                  "What can you do to stand up for the Lord’s servants when they are criticized or misunderstood? (Jeremiah 38:8–10)"
            ]
      },
    "45": {
            "reading": "Ezekiel 1–3; 33–34; 36–37; 47",
            "theme": "November 2–8: “A New Heart Also Will I Give You”",
            "intro": "Ezekiel served as a watchman on the tower to warn Israel. He saw visions of the dry bones coming to life by the breath of the Lord, the stick of Judah and the stick of Joseph joining together, and healing waters flowing from the temple.",
            "ideas": "1. Ezekiel 33:1–9: The duty of the watchman on the tower to sound the trumpet and warn the people in love.\n2. Ezekiel 36:26–27: “A new heart also will I give you... and I will put my spirit within you.”\n3. Ezekiel 37:15–20: The stick of Judah (the Bible) and the stick of Joseph (the Book of Mormon) become one.\n4. Ezekiel 47:1–12: Waters flowing from the temple bring healing, life, and fruitfulness to the earth.",
            "rawIdeas": [
                  "Ezekiel 33:1–9: The duty of the watchman on the tower to sound the trumpet and warn the people in love.",
                  "Ezekiel 36:26–27: “A new heart also will I give you... and I will put my spirit within you.”",
                  "Ezekiel 37:15–20: The stick of Judah (the Bible) and the stick of Joseph (the Book of Mormon) become one.",
                  "Ezekiel 47:1–12: Waters flowing from the temple bring healing, life, and fruitfulness to the earth."
            ],
            "reflections": [
                  "How have the Bible and the Book of Mormon united in your hands to give you a powerful testimony of Jesus Christ? (Ezekiel 37:19)",
                  "How has the Holy Ghost given you a \"new heart\" and softened your desires toward others? (Ezekiel 36:26)",
                  "How do the healing waters of the temple bless you and your ancestors? (Ezekiel 47:9)"
            ]
      },
    "46": {
            "reading": "Daniel 1–6",
            "theme": "November 9–15: “There Is No Other God That Can Deliver”",
            "intro": "Daniel and his companions refused to defile themselves with the king’s meat, interpreted Nebuchadnezzar’s dream of the kingdom of God rolling forth, survived the burning fiery furnace, and were delivered from the lions’ den through steadfast faith in God.",
            "ideas": "1. Daniel 1:8–20: Choosing obedience to health and moral standards brings wisdom, knowledge, and spiritual strength.\n2. Daniel 2:34–45: The stone cut out of the mountain without hands is the Church of Jesus Christ rolling forth.\n3. Daniel 3:16–18: Shadrach, Meshach, and Abed-nego’s \"but if not\" faith in the fiery furnace.\n4. Daniel 6:10–23: Daniel’s unwavering daily prayer delivered him safely from the lions’ den.",
            "rawIdeas": [
                  "Daniel 1:8–20: Choosing obedience to health and moral standards brings wisdom, knowledge, and spiritual strength.",
                  "Daniel 2:34–45: The stone cut out of the mountain without hands is the Church of Jesus Christ rolling forth.",
                  "Daniel 3:16–18: Shadrach, Meshach, and Abed-nego’s \"but if not\" faith in the fiery furnace.",
                  "Daniel 6:10–23: Daniel’s unwavering daily prayer delivered him safely from the lions’ den."
            ],
            "reflections": [
                  "How does developing \"but if not\" faith help you remain loyal to God regardless of immediate outcomes? (Daniel 3:18)",
                  "How does your daily personal prayer reflect Daniel’s devotion? (Daniel 6:10)",
                  "How can you stand out with integrity in your school, work, or social circle as Daniel did? (Daniel 1:8)"
            ]
      },
    "47": {
            "reading": "Hosea 1–3; 6; 14; Joel 1–3",
            "theme": "November 16–22: “I Will Love Them Freely”",
            "intro": "Hosea’s marriage symbolized the Lord’s enduring, loyal love for covenant Israel despite their unfaithfulness. Joel prophesied of the last days when the Lord would pour out His Spirit upon all flesh and sons and daughters would prophesy.",
            "ideas": "1. Hosea 2:19–20: The Lord betroths us unto Him forever in righteousness, lovingkindness, and mercies.\n2. Hosea 6:6: “For I desired mercy, and not sacrifice; and the knowledge of God more than burnt offerings.”\n3. Hosea 14:4: “I will heal their backsliding, I will love them freely.”\n4. Joel 2:28–32: In the last days, the Lord will pour out His Spirit upon all flesh.",
            "rawIdeas": [
                  "Hosea 2:19–20: The Lord betroths us unto Him forever in righteousness, lovingkindness, and mercies.",
                  "Hosea 6:6: “For I desired mercy, and not sacrifice; and the knowledge of God more than burnt offerings.”",
                  "Hosea 14:4: “I will heal their backsliding, I will love them freely.”",
                  "Joel 2:28–32: In the last days, the Lord will pour out His Spirit upon all flesh."
            ],
            "reflections": [
                  "How has experiencing the Lord’s unconditional love and forgiveness healed your heart? (Hosea 14:4)",
                  "How have you witnessed the fulfillment of Joel’s prophecy that the Spirit is being poured out today? (Joel 2:28)",
                  "How can you show steadfast loyalty in your covenants with Heavenly Father? (Hosea 6:6)"
            ]
      },
    "48": {
            "reading": "Amos; Obadiah; Jonah; Micah",
            "theme": "November 23–29: “He Delighteth in Mercy”",
            "intro": "Amos revealed that the Lord God will do nothing without revealing His secret unto His servants the prophets. Jonah learned that God’s mercy extends to all nations, and Micah taught that what the Lord requires is to do justly, love mercy, and walk humbly with God.",
            "ideas": "1. Amos 3:7: “Surely the Lord God will do nothing, but he revealeth his secret unto his servants the prophets.”\n2. Amos 8:11–12: Spiritual famine is prevented by feast upon the words of living prophets.\n3. Jonah 1–4: God is full of grace and compassion for all who repent and seek Him.\n4. Micah 6:8; 7:18–19: To do justly, to love mercy, and to walk humbly with thy God.",
            "rawIdeas": [
                  "Amos 3:7: “Surely the Lord God will do nothing, but he revealeth his secret unto his servants the prophets.”",
                  "Amos 8:11–12: Spiritual famine is prevented by feast upon the words of living prophets.",
                  "Jonah 1–4: God is full of grace and compassion for all who repent and seek Him.",
                  "Micah 6:8; 7:18–19: To do justly, to love mercy, and to walk humbly with thy God."
            ],
            "reflections": [
                  "How does listening to living prophets protect you from spiritual famine in the world? (Amos 8:11)",
                  "What does it mean in your daily discipleship to \"walk humbly with thy God\"? (Micah 6:8)",
                  "How can you overcome hesitation and share the gospel with love as Jonah was called to do? (Jonah 3:1–3)"
            ]
      },
    "49": {
            "reading": "Nahum; Habakkuk; Zephaniah; Haggai",
            "theme": "November 30–December 6: “The Lord Thy God in the Midst of Thee Is Mighty”",
            "intro": "Habakkuk questioned the Lord about wickedness but resolved: “Yet I will rejoice in the Lord, I will joy in the God of my salvation.” Haggai urged the returned exiles to “consider your ways” and build the house of the Lord before their own ceiled houses.",
            "ideas": "1. Habakkuk 2:1–4; 3:17–19: The just shall live by his faith; we can rejoice in God even when earthly harvests fail.\n2. Zephaniah 3:14–17: “The Lord thy God in the midst of thee is mighty; he will save, he will rejoice over thee with joy.”\n3. Haggai 1:1–8: “Consider your ways” — putting the temple and Lord’s priorities first.\n4. Haggai 2:6–9: The glory of the Lord’s holy temple shall surpass all earthly treasures.",
            "rawIdeas": [
                  "Habakkuk 2:1–4; 3:17–19: The just shall live by his faith; we can rejoice in God even when earthly harvests fail.",
                  "Zephaniah 3:14–17: “The Lord thy God in the midst of thee is mighty; he will save, he will rejoice over thee with joy.”",
                  "Haggai 1:1–8: “Consider your ways” — putting the temple and Lord’s priorities first.",
                  "Haggai 2:6–9: The glory of the Lord’s holy temple shall surpass all earthly treasures."
            ],
            "reflections": [
                  "How can you \"consider your ways\" and ensure God’s kingdom is your highest priority? (Haggai 1:5)",
                  "When temporal circumstances are difficult, how can you still \"joy in the God of your salvation\"? (Habakkuk 3:18)",
                  "How does knowing the Lord \"rejoices over you with joy\" strengthen your sense of worth? (Zephaniah 3:17)"
            ]
      },
    "50": {
            "reading": "Zechariah 1–3; 7–14; Malachi 1–2",
            "theme": "December 7–13: “Return unto Me, and I Will Return unto You”",
            "intro": "Zechariah foretold Christ’s triumphal entry upon a colt and His Second Coming to the Mount of Olives. Malachi warned against offering blemished sacrifices to God and pleaded for honoring sacred marriage covenants.",
            "ideas": "1. Zechariah 1:3: “Turn ye unto me, saith the Lord of hosts, and I will turn unto you.”\n2. Zechariah 9:9: “Rejoice greatly, O daughter of Zion... behold, thy King cometh unto thee: he is just, and having salvation.”\n3. Zechariah 13:6: In His Second Coming, the Savior will show the wounds in His hands received in the house of His friends.\n4. Malachi 2:13–16: Honor your marriage covenants with fidelity and love.",
            "rawIdeas": [
                  "Zechariah 1:3: “Turn ye unto me, saith the Lord of hosts, and I will turn unto you.”",
                  "Zechariah 9:9: “Rejoice greatly, O daughter of Zion... behold, thy King cometh unto thee: he is just, and having salvation.”",
                  "Zechariah 13:6: In His Second Coming, the Savior will show the wounds in His hands received in the house of His friends.",
                  "Malachi 2:13–16: Honor your marriage covenants with fidelity and love."
            ],
            "reflections": [
                  "What invitation from the Savior to \"return unto Him\" can you accept this week? (Zechariah 1:3)",
                  "How does Zechariah’s prophecy of the Savior’s triumphal entry build your testimony of Jesus Christ? (Zechariah 9:9)",
                  "How can you give the Lord your best offering of heart and mind rather than a \"blemished\" effort? (Malachi 1:8)"
            ]
      },
    "51": {
            "reading": "Christmas",
            "theme": "December 14–20: “Unto Us a Child Is Born”",
            "intro": "At Christmas we celebrate the birth of Jesus Christ, the Son of God and Light of the World. He came to earth in humility in Bethlehem to offer the infinite and eternal sacrifice that brings peace on earth and goodwill to all mankind.",
            "ideas": "1. Isaiah 7:14; 9:6–7: For unto us a child is born, unto us a son is given; and His name shall be called Wonderful, Counsellor, Prince of Peace.\n2. Micah 5:2: Prophecy that Bethlehem would be the birthplace of the Ruler in Israel.\n3. Luke 2:1–20: The angelic announcement of good tidings of great joy and the shepherds’ prompt worship.\n4. Matthew 2:1–12: The Wise Men brought precious gifts to worship the Christ child.",
            "rawIdeas": [
                  "Isaiah 7:14; 9:6–7: For unto us a child is born, unto us a son is given; and His name shall be called Wonderful, Counsellor, Prince of Peace.",
                  "Micah 5:2: Prophecy that Bethlehem would be the birthplace of the Ruler in Israel.",
                  "Luke 2:1–20: The angelic announcement of good tidings of great joy and the shepherds’ prompt worship.",
                  "Matthew 2:1–12: The Wise Men brought precious gifts to worship the Christ child."
            ],
            "reflections": [
                  "What gift of devotion, service, or forgiveness can you offer the Savior this Christmas? (Matthew 2:11)",
                  "How does the title \"Prince of Peace\" manifest in your personal life and home? (Isaiah 9:6)",
                  "How can your family focus on the true light of Christ amidst holiday activities? (Luke 2:14)"
            ]
      },
    "52": {
            "reading": "Malachi 3–4",
            "theme": "December 21–27: “He Shall Turn the Heart of the Fathers to the Children”",
            "intro": "The Old Testament concludes with Malachi’s glorious prophecy of the mission of Elijah. Elijah was promised to return in the latter days to turn the hearts of the fathers to the children, restoring the sealing keys that unite families for eternity.",
            "ideas": "1. Malachi 3:8–12: Paying an honest tithe opens the windows of heaven and pours out blessings beyond measure.\n2. Malachi 3:16–18: The Lord remembers His jewels—those who fear Him and think upon His name.\n3. Malachi 4:1–3: The Sun of righteousness shall arise with healing in His wings.\n4. Malachi 4:5–6; D&C 110:13–16: Elijah restored the sealing keys to Joseph Smith in the Kirtland Temple, uniting families across generations.",
            "rawIdeas": [
                  "Malachi 3:8–12: Paying an honest tithe opens the windows of heaven and pours out blessings beyond measure.",
                  "Malachi 3:16–18: The Lord remembers His jewels—those who fear Him and think upon His name.",
                  "Malachi 4:1–3: The Sun of righteousness shall arise with healing in His wings.",
                  "Malachi 4:5–6; D&C 110:13–16: Elijah restored the sealing keys to Joseph Smith in the Kirtland Temple, uniting families across generations."
            ],
            "reflections": [
                  "How has living the law of tithing brought spiritual and temporal protection to your family? (Malachi 3:10)",
                  "How are you participating in temple and family history work to turn your heart to your ancestors? (Malachi 4:6)",
                  "How has studying the Old Testament this year strengthened your foundation in Jesus Christ?"
            ]
      }
  };

  const cur = lessonNum && curriculumMap[lessonNum];

  if ((!readingBlock || readingBlock === 'Scripture Reading Block') && cur) readingBlock = cur.reading;
  if ((!studyTheme || studyTheme === 'Come, Follow Me Lesson') && cur) studyTheme = cur.theme;
  if ((!introduction || introduction.indexOf('Spirit guides us') !== -1) && cur) introduction = cur.intro;

  function formatNumberedIdeas(arr) {
    return arr.slice(0, 4).map(function(item, idx) {
      var trimmed = String(item).trim();
      if (/^\d+\.\s*/.test(trimmed)) return trimmed;
      return (idx + 1) + '. ' + trimmed;
    }).join('\n');
  }

  if (ideasList.length > 0) {
    ideasForLearning = formatNumberedIdeas(ideasList);
  } else if (cur && cur.ideas) {
    ideasForLearning = cur.ideas;
  }

  if (cur && cur.reflections && cur.reflections.length > 0) {
    reflectionOptions = cur.reflections;
  } else {
    reflectionOptions = [
      'How does the doctrine taught in ' + (readingBlock || 'this week’s study') + ' help you turn to the Savior for comfort and forgiveness?',
      'In what ways can you share what the Lord has done for your soul with your family and ministering friends?',
      'What specific invitation from this lesson will you act upon to increase your faith in Jesus Christ?'
    ];
  }

  function extractScripture(reading, ideas, intro) {
    if (ideas && ideas.length > 0) {
      for (var i = 0; i < ideas.length; i++) {
        var rawIdea = String(ideas[i]).replace(/^\d+\.\s*/, '').trim();
        var match = rawIdea.match(/^([A-Za-z0-9\s]+?\s+\d+:\d+(?:[–-]\d+)?):?\s*(.+)$/);
        if (match) {
          return '"' + match[2].trim() + '" — ' + match[1].trim();
        }
      }
    }
    var primaryRef = (reading || '').split(';')[0].split(',')[0].trim();
    if (primaryRef) {
      return '"Learn of me, and listen to my words; walk in the meekness of my Spirit, and you shall have peace in me." — ' + primaryRef;
    }
    return '"For behold, this is my work and my glory—to bring to pass the immortality and eternal life of man." — Moses 1:39';
  }

  return {
    ok: true,
    data: {
      url: url,
      reading_block: readingBlock || 'Scripture Reading Block',
      study_theme: studyTheme || 'Come, Follow Me Lesson',
      introduction: introduction || 'As we study the scriptures this week, the Spirit guides us to deepen our testimony and discipleship in Jesus Christ.',
      ideas_for_learning: ideasForLearning || '1. Pondering the scriptures invites the Holy Ghost into our homes.\n2. Jesus Christ is our Savior and Redeemer.',
      reflection_options: reflectionOptions,
      selected_reflection: reflectionOptions[0],
      scripture_of_the_week: extractScripture(readingBlock, ideasList.length > 0 ? ideasList : (cur ? cur.rawIdeas : null), introduction)
    }
  };
}

function handleGenerateCfm(body) {
  return handleGenerateCfmFromUrl(body);
}

function handleGenerateCfmAi(body) {
  const lesson = sanitizeString(body.lesson || 'Come, Follow Me');
  const scripture = sanitizeString(body.scripture || '');
  
  // Intelligent theological prompt generator for Latter-day Saint curriculum
  const discussion = `As your family studies ${lesson}${scripture ? ' (' + scripture + ')' : ''}, ponder how applying these principles helps you draw closer to the Savior Jesus Christ in your daily discipleship.`;
  const challenge = `Select one verse from ${scripture || lesson} this week to memorize and share during family home evening or your personal prayer.`;
  const studyTip = `Look for instances where faith led to action and note the blessings that followed.`;

  return {
    ok: true,
    data: {
      cfm_discussion_question: discussion,
      cfm_family_challenge: challenge,
      cfm_study_tip: studyTip
    }
  };
}

// ─── User Handlers ────────────────────────────────────────────────────────────

function handleListUsers(params) {
  const session = requirePermission(params.token, 'USER_MANAGE');
  const users = dbReadAll('USERS').map(u => {
    const { password_hash, ...safe } = u; // Never return password hash
    return safe;
  });
  return { ok: true, data: users };
}

function handleCreateUser(body) {
  const session = requirePermission(body.token, 'USER_MANAGE');
  validateRequired(body, ['username', 'role', 'temp_password']);
  validateRole(body.role);
  
  const mId = sanitizeString(body.member_id || body.members_id);
  let member = null;
  if (mId) {
    member = dbFindOne('MEMBERS_LIST', 'member_id', mId) || dbFindOne('MEMBERS_LIST', 'members_id', mId);
  }

  const name = sanitizeString(body.name || (member && member.name));
  const email = sanitizeEmail(body.email || (member && member.email));
  if (!name) throw new Error('Full Name is required or must be resolved from Member ID');
  if (!email) throw new Error('Email is required or must be resolved from Member ID');
  
  const existingUsername = dbFindOne('USERS', 'username', sanitizeString(body.username).toLowerCase());
  if (existingUsername) throw new Error('Username already exists');
  
  const existingEmail = dbFind('USERS', u => u.email === email);
  if (existingEmail.length > 0) throw new Error('Email already in use');
  
  const user = {
    user_id: generateId('USR'),
    member_id: mId,
    members_id: mId,
    name: name,
    preferred_name: sanitizeString(body.preferred_name || (member && member.preferred_name)),
    username: sanitizeString(body.username).toLowerCase(),
    email: email,
    password_hash: hashPassword(body.temp_password),
    role: sanitizeString(body.role),
    organisation: sanitizeString(body.organisation || (member && member.organisation)),
    calling: sanitizeString(body.calling || (member && member.calling)),
    phone: sanitizeString(body.phone || (member && member.phone)),
    whatsapp: sanitizeString(body.whatsapp || (member && member.whatsapp)),
    gender: sanitizeString(body.gender || (member && member.gender)),
    address: sanitizeString(body.address || (member && member.address)),
    lga: sanitizeString(body.lga || (member && member.lga)),
    state: sanitizeString(body.state || (member && member.state)),
    country: sanitizeString(body.country || (member && member.country)),
    emergency_contact_name: sanitizeString(body.emergency_contact_name),
    emergency_contact_phone: sanitizeString(body.emergency_contact_phone),
    signature_data_url: sanitizeString(body.signature_data_url),
    notes: sanitizeString(body.notes || (member && member.notes)),
    created_date: now(),
    last_login_date: '',
    must_reset_password: true,
    disabled: false,
  };
  
  dbInsert('USERS', user);
  
  const { password_hash, ...safeUser } = user;
  auditLog(session.user_id, 'CREATE', 'USERS', user.user_id, null, safeUser, 'OK');
  return { ok: true, data: safeUser };
}

function handleUpdateUser(body) {
  const session = requirePermission(body.token, 'USER_MANAGE');
  validateRequired(body, ['user_id']);
  
  const mId = sanitizeString(body.member_id || body.members_id);

  const updates = {
    name: sanitizeString(body.name),
    preferred_name: sanitizeString(body.preferred_name),
    email: sanitizeEmail(body.email),
    role: sanitizeString(body.role),
    organisation: sanitizeString(body.organisation),
    calling: sanitizeString(body.calling),
    phone: sanitizeString(body.phone),
  };
  
  if (mId !== undefined) {
    updates.member_id = mId;
    updates.members_id = mId;
  }
  
  if (body.role) validateRole(body.role);
  
  const result = dbUpdate('USERS', 'user_id', body.user_id, updates);
  auditLog(session.user_id, 'UPDATE', 'USERS', body.user_id, null, updates, 'OK');
  return { ok: true };
}

function handleDisableUser(body) {
  const session = requirePermission(body.token, 'USER_MANAGE');
  validateRequired(body, ['user_id']);
  
  if (body.user_id === session.user_id) throw new Error('Cannot disable your own account');
  
  const user = dbFindOne('USERS', 'user_id', body.user_id);
  if (!user) throw new Error('User not found');
  
  const newDisabled = !user.disabled;
  dbUpdate('USERS', 'user_id', body.user_id, { disabled: newDisabled });
  
  auditLog(session.user_id, newDisabled ? 'DISABLE_USER' : 'ENABLE_USER', 'USERS', body.user_id, { disabled: user.disabled }, { disabled: newDisabled }, 'OK');
  return { ok: true };
}

function handleResetUserPassword(body) {
  const session = requirePermission(body.token, 'USER_MANAGE');
  validateRequired(body, ['user_id', 'temp_password']);
  
  if (!body.temp_password || body.temp_password.length < APP_CONFIG.PASSWORD_MIN_LENGTH) {
    throw new Error('Temporary password too short');
  }
  
  dbUpdate('USERS', 'user_id', body.user_id, {
    password_hash: hashPassword(body.temp_password),
    must_reset_password: true,
  });
  
  auditLog(session.user_id, 'RESET_PASSWORD', 'USERS', body.user_id, null, null, 'OK');
  return { ok: true };
}

function handleGetProfile(params) {
  const session = requireAuth(params.token);
  const user = dbFindOne('USERS', 'user_id', session.user_id);
  if (!user) throw new Error('User record not found');
  const { password_hash, ...safeUser } = user;
  return { ok: true, data: safeUser };
}

function handleUpdateProfile(body) {
  const session = requireAuth(body.token);
  const targetUserId = ((session.role === 'ADMIN' || session.role === 'BISHOPRIC') && body.user_id) ? body.user_id : session.user_id;
  const user = dbFindOne('USERS', 'user_id', targetUserId);
  if (!user) throw new Error('User record not found');

  const updates = {};
  if (body.name !== undefined) updates.name = sanitizeString(body.name);
  if (body.preferred_name !== undefined) updates.preferred_name = sanitizeString(body.preferred_name);
  if (body.gender !== undefined) updates.gender = sanitizeString(body.gender);
  if (body.phone !== undefined) updates.phone = sanitizeString(body.phone);
  if (body.whatsapp !== undefined) updates.whatsapp = sanitizeString(body.whatsapp);
  if (body.address !== undefined) updates.address = sanitizeString(body.address);
  if (body.lga !== undefined) updates.lga = sanitizeString(body.lga);
  if (body.state !== undefined) updates.state = sanitizeString(body.state);
  if (body.country !== undefined) updates.country = sanitizeString(body.country);
  if (body.emergency_contact_name !== undefined) updates.emergency_contact_name = sanitizeString(body.emergency_contact_name);
  if (body.signature_data_url !== undefined) {
    const s = sanitizeString(body.signature_data_url);
    if (s) {
      updates.signature_data_url = s;
    } else if (body.clear_signature === true || body.explicit_clear_signature === true) {
      updates.signature_data_url = '';
    } else if (!user.signature_data_url) {
      updates.signature_data_url = '';
    }
  }
  if (body.notes !== undefined && (session.role === 'ADMIN' || session.role === 'BISHOPRIC')) updates.notes = sanitizeString(body.notes);

  if (body.email !== undefined) {
    const email = sanitizeEmail(body.email);
    if (email && email !== user.email) {
      const existing = dbFind('USERS', u => u.email === email && u.user_id !== targetUserId);
      if (existing.length > 0) throw new Error('Email address is already in use by another account');
      updates.email = email;
    }
  }

  if (body.username !== undefined) {
    const username = sanitizeString(body.username).toLowerCase();
    if (username && username !== (user.username || '').toLowerCase()) {
      if (session.role !== 'ADMIN' && session.role !== 'BISHOPRIC' && (Number(user.username_change_count) >= 1 || user.username_changed === true || user.username_changed === 'true')) {
        throw new Error('You can only update your username once by yourself. Please contact the Bishop to request further changes.');
      }
      const existing = dbFind('USERS', u => (u.username || '').toLowerCase() === username && u.user_id !== targetUserId);
      if (existing.length > 0) throw new Error('Username is already in use by another account');
      updates.username = username;
      if (session.role !== 'ADMIN' && session.role !== 'BISHOPRIC') {
        updates.username_change_count = (Number(user.username_change_count) || 0) + 1;
        updates.username_changed = true;
      }
    }
  }

  // Handle password update if supplied
  if (body.new_password) {
    if (body.confirm_password && body.new_password !== body.confirm_password) {
      throw new Error('New password and confirmation password do not match');
    }
    if (!body.current_password && session.role !== 'ADMIN') {
      throw new Error('Current password is required to set a new password');
    }
    if (body.current_password && !verifyPassword(body.current_password, user.password_hash)) {
      throw new Error('Current password incorrect');
    }
    if (body.new_password.length < 6) {
      throw new Error('New password must be at least 6 characters');
    }
    updates.password_hash = hashPassword(body.new_password);
    updates.must_reset_password = false;
  }

  const result = dbUpdate('USERS', 'user_id', targetUserId, updates);
  const { password_hash, ...safeUpdated } = result.updated;
  auditLog(session.user_id, 'UPDATE_PROFILE', 'USERS', targetUserId, null, safeUpdated, 'OK');
  return { ok: true, data: safeUpdated };
}

// ─── Settings Handlers ────────────────────────────────────────────────────────

function handleGetSettings(params) {
  const session = requireAuth(params.token);
  const settings = settingsGetAll();
  return { ok: true, data: settings };
}

function handleAdminUpdateSettings(body) {
  const session = requirePermission(body.token, 'SETTINGS_EDIT');
  
  let patch;
  try { patch = typeof body.patch === 'string' ? JSON.parse(body.patch) : body.patch; }
  catch(e) { throw new Error('Invalid patch JSON'); }
  
  Object.entries(patch).forEach(([k, v]) => settingsSet(k, String(v)));
  
  auditLog(session.user_id, 'UPDATE', 'UNIT_SETTINGS', 'BATCH', null, patch, 'OK');
  return { ok: true };
}

function handleRequestSettingsChange(body) {
  const session = requirePermission(body.token, 'SETTINGS_REQUEST');
  validateRequired(body, ['patch', 'reason']);
  
  const request = {
    request_id: generateId('SR'),
    requested_by: session.user_id,
    status: 'PENDING',
    patch: typeof body.patch === 'string' ? body.patch : JSON.stringify(body.patch),
    reason: sanitizeString(body.reason),
    decided_by: '',
    decided_date: '',
    created_date: now(),
  };
  
  dbInsert('SETTINGS_REQUESTS', request);
  notifyRoles(['ADMIN'], 'SETTINGS_REQUEST', 'Settings Change Request', `${session.name} has requested a settings change.`, { request_id: request.request_id });
  
  auditLog(session.user_id, 'CREATE', 'SETTINGS_REQUESTS', request.request_id, null, request, 'OK');
  return { ok: true, data: request };
}

function handleListSettingsRequests(params) {
  const session = requireAuth(params.token);
  let requests = dbReadAll('SETTINGS_REQUESTS');
  
  // Sort descending by created_date
  requests.sort((a, b) => (b.created_date || '').localeCompare(a.created_date || ''));
  return { ok: true, data: requests };
}

function handleApproveSettingsRequest(body) {
  const session = requirePermission(body.token, 'SETTINGS_EDIT');
  validateRequired(body, ['request_id']);
  
  const request = dbFindOne('SETTINGS_REQUESTS', 'request_id', body.request_id);
  if (!request) throw new Error('Settings request not found');
  if (request.status !== 'PENDING') throw new Error('Request is not in PENDING state');
  
  let patch = {};
  try {
    patch = typeof request.patch === 'string' ? JSON.parse(request.patch) : request.patch;
  } catch(e) {
    throw new Error('Invalid patch format in request');
  }
  
  // Apply patch to UNIT_SETTINGS
  Object.entries(patch).forEach(([k, v]) => settingsSet(k, String(v)));
  
  // Update request status
  dbUpdate('SETTINGS_REQUESTS', 'request_id', body.request_id, {
    status: 'APPROVED',
    decided_by: session.user_id,
    decided_date: now(),
  });
  
  // Notify requester
  if (request.requested_by) {
    createNotification(request.requested_by, 'SETTINGS_APPROVED',
      'Settings Change Request Approved',
      `Your settings change request has been approved and applied by ${session.name}.${body.comment ? ' Comment: ' + body.comment : ''}`,
      { request_id: request.request_id });
  }
  
  auditLog(session.user_id, 'APPROVE', 'SETTINGS_REQUESTS', body.request_id, { status: 'PENDING' }, { status: 'APPROVED', patch: patch }, 'OK');
  return { ok: true, message: 'Settings request approved and applied' };
}

function handleRejectSettingsRequest(body) {
  const session = requirePermission(body.token, 'SETTINGS_EDIT');
  validateRequired(body, ['request_id']);
  
  const request = dbFindOne('SETTINGS_REQUESTS', 'request_id', body.request_id);
  if (!request) throw new Error('Settings request not found');
  if (request.status !== 'PENDING') throw new Error('Request is not in PENDING state');
  
  // Update request status
  dbUpdate('SETTINGS_REQUESTS', 'request_id', body.request_id, {
    status: 'REJECTED',
    decided_by: session.user_id,
    decided_date: now(),
  });
  
  // Notify requester
  if (request.requested_by) {
    createNotification(request.requested_by, 'SETTINGS_REJECTED',
      'Settings Change Request Rejected',
      `Your settings change request was rejected by ${session.name}.${body.comment ? ' Comment: ' + body.comment : ''}`,
      { request_id: request.request_id });
  }
  
  auditLog(session.user_id, 'REJECT', 'SETTINGS_REQUESTS', body.request_id, { status: 'PENDING' }, { status: 'REJECTED' }, 'OK');
  return { ok: true, message: 'Settings request rejected' };
}

// ─── Audit Log Handler ────────────────────────────────────────────────────────

function handleListAuditLogs(params) {
  const session = requirePermission(params.token, 'AUDIT_VIEW');
  const limit = sanitizeNumber(params.limit, 100);
  const logs = dbReadAll('AUDIT_LOG');
  
  // Sort by timestamp descending, return most recent first
  logs.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  return { ok: true, data: logs.slice(0, limit) };
}

// ─── Sync Handlers ────────────────────────────────────────────────────────────

function handleSyncPing(params) {
  let userActive = true;
  if (params && params.token) {
    try {
      const session = requireAuth(params.token);
      const user = dbFindOne('USERS', 'user_id', session.user_id);
      if (user && (user.disabled === true || user.disabled === 'TRUE')) {
        throw new Error('Account disabled');
      }
    } catch(e) {
      return { ok: false, error: 'Unauthorized: active session terminated or account disabled.' };
    }
  }
  return { ok: true, ts: new Date().toISOString(), version: APP_CONFIG.VERSION, userActive: userActive };
}

function handleSyncExport(params) {
  const session = requirePermission(params.token, 'SETTINGS_EDIT');
  return exportAllData();
}

function handleSyncImport(body) {
  const session = requirePermission(body.token, 'SETTINGS_EDIT');
  // Import is read-only in this MVP — import validation is left for future implementation
  auditLog(session.user_id, 'SYNC_IMPORT', 'SYSTEM', 'import', null, { attempted: true }, 'OK',
    'Full import not implemented in MVP — use initializeDatabase() for schema setup');
  return { ok: true, message: 'Import validation acknowledged. Manual restore recommended for safety.' };
}

function handleSyncRecord(body) {
  const session = requireAuth(body.token);
  // Record pending sync operations — processed individually
  return { ok: true };
}

function handleMaintenanceAlignDatabase(body) {
  const session = requirePermission(body.token, 'SETTINGS_EDIT');
  const res = fixDatabaseAlignment();
  auditLog(session.user_id, 'ALIGN_DATABASE', 'SYSTEM', 'all', null, res, 'OK');
  return { ok: true, data: res };
}

// ─── Other Ward Meetings Agendas Handlers ─────────────────────────────────────

function handleListOtherAgendas(params) {
  const session = requirePermission(params.token, 'OTHER_AGENDA_VIEW');
  let list = dbReadAll('OTHER_AGENDAS');

  // Draft Privacy: non-admin/bishopric users only see their own drafts + all submitted/approved
  if (session.role !== 'ADMIN' && session.role !== 'BISHOPRIC') {
    list = list.filter(a => a.state !== 'DRAFT' || a.created_by === session.user_id);
  }

  // Filter by meeting_type if provided
  if (params.meeting_type) {
    list = list.filter(a => a.meeting_type === params.meeting_type);
  }

  // Filter by state if provided
  if (params.state) {
    list = list.filter(a => a.state === params.state);
  }

  // Sort chronologically descending
  list.sort((a, b) => {
    const dateA = a.date || '';
    const dateB = b.date || '';
    return dateB.localeCompare(dateA);
  });

  return { ok: true, data: list };
}

function handleGetOtherAgenda(params) {
  const session = requirePermission(params.token, 'OTHER_AGENDA_VIEW');
  validateRequired(params, ['other_agenda_id']);
  const agenda = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', params.other_agenda_id);
  if (!agenda) throw new Error('Agenda not found');

  return { ok: true, data: agenda };
}

function handleCreateOtherAgenda(body) {
  const session = requirePermission(body.token, 'OTHER_AGENDA_CREATE');
  validateRequired(body, ['meeting_type', 'date', 'title']);

  const agendaId = generateId('OTH');
  const isDirectApprove = body.state === 'APPROVED' && (session.role === 'ADMIN' || session.role === 'BISHOPRIC');
  const state = isDirectApprove ? 'APPROVED' : (body.state || 'DRAFT');

  const record = {
    other_agenda_id: agendaId,
    meeting_type: sanitizeString(body.meeting_type),
    meeting_type_other: sanitizeString(body.meeting_type_other || ''),
    title: sanitizeString(body.title),
    date: sanitizeString(body.date),
    start_time: sanitizeString(body.start_time || '7:00 AM'),
    end_time: sanitizeString(body.end_time || '8:00 AM'),
    venue: sanitizeString(body.venue || "Bishop's Office / Council Room"),
    presiding: sanitizeString(body.presiding || ''),
    presiding_role: sanitizeString(body.presiding_role || 'Bishop'),
    conducting: sanitizeString(body.conducting || ''),
    conducting_role: sanitizeString(body.conducting_role || '1st Counselor'),
    opening_hymn: sanitizeString(body.opening_hymn || ''),
    opening_prayer: sanitizeString(body.opening_prayer || ''),
    spiritual_thought_by: sanitizeString(body.spiritual_thought_by || ''),
    spiritual_thought_topic: sanitizeString(body.spiritual_thought_topic || ''),
    closing_remarks_by: sanitizeString(body.closing_remarks_by || ''),
    closing_prayer: sanitizeString(body.closing_prayer || ''),
    attendees: typeof body.attendees === 'string' ? body.attendees : JSON.stringify(body.attendees || []),
    topics: typeof body.topics === 'string' ? body.topics : JSON.stringify(body.topics || []),
    assignments: typeof body.assignments === 'string' ? body.assignments : JSON.stringify(body.assignments || []),
    general_notes: sanitizeString(body.general_notes || ''),
    state: state,
    created_by: session.user_id,
    created_by_name: session.name,
    created_date: new Date().toISOString(),
    approved_by: isDirectApprove ? session.user_id : '',
    approved_by_name: isDirectApprove ? session.name : '',
    approved_date: isDirectApprove ? new Date().toISOString() : '',
    email_sent_count: 0,
    updated_date: new Date().toISOString(),
  };

  dbInsert('OTHER_AGENDAS', record);
  auditLog(session.user_id, 'CREATE', 'OTHER_AGENDAS', agendaId, null, record, 'OK');

  let emailSummary = null;
  if (state === 'APPROVED') {
    emailSummary = sendOtherAgendaNotifications(record);
    if (emailSummary && emailSummary.sentCount > 0) {
      dbUpdate('OTHER_AGENDAS', 'other_agenda_id', agendaId, {
        email_sent_count: emailSummary.sentCount,
        updated_date: new Date().toISOString(),
      });
    }
  }

  return { ok: true, data: record, emailSummary: emailSummary };
}

function handleUpdateOtherAgenda(body) {
  const session = requirePermission(body.token, 'OTHER_AGENDA_EDIT');
  validateRequired(body, ['other_agenda_id']);

  const existing = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id);
  if (!existing) throw new Error('Agenda not found');

  const patch = {
    updated_date: new Date().toISOString(),
  };

  if (body.meeting_type !== undefined) patch.meeting_type = sanitizeString(body.meeting_type);
  if (body.meeting_type_other !== undefined) patch.meeting_type_other = sanitizeString(body.meeting_type_other);
  if (body.title !== undefined) patch.title = sanitizeString(body.title);
  if (body.date !== undefined) patch.date = sanitizeString(body.date);
  if (body.start_time !== undefined) patch.start_time = sanitizeString(body.start_time);
  if (body.end_time !== undefined) patch.end_time = sanitizeString(body.end_time);
  if (body.venue !== undefined) patch.venue = sanitizeString(body.venue);
  if (body.presiding !== undefined) patch.presiding = sanitizeString(body.presiding);
  if (body.presiding_role !== undefined) patch.presiding_role = sanitizeString(body.presiding_role);
  if (body.conducting !== undefined) patch.conducting = sanitizeString(body.conducting);
  if (body.conducting_role !== undefined) patch.conducting_role = sanitizeString(body.conducting_role);
  if (body.opening_hymn !== undefined) patch.opening_hymn = sanitizeString(body.opening_hymn);
  if (body.opening_prayer !== undefined) patch.opening_prayer = sanitizeString(body.opening_prayer);
  if (body.spiritual_thought_by !== undefined) patch.spiritual_thought_by = sanitizeString(body.spiritual_thought_by);
  if (body.spiritual_thought_topic !== undefined) patch.spiritual_thought_topic = sanitizeString(body.spiritual_thought_topic);
  if (body.closing_remarks_by !== undefined) patch.closing_remarks_by = sanitizeString(body.closing_remarks_by);
  if (body.closing_prayer !== undefined) patch.closing_prayer = sanitizeString(body.closing_prayer);
  if (body.attendees !== undefined) patch.attendees = typeof body.attendees === 'string' ? body.attendees : JSON.stringify(body.attendees);
  if (body.topics !== undefined) patch.topics = typeof body.topics === 'string' ? body.topics : JSON.stringify(body.topics);
  if (body.assignments !== undefined) patch.assignments = typeof body.assignments === 'string' ? body.assignments : JSON.stringify(body.assignments);
  if (body.general_notes !== undefined) patch.general_notes = sanitizeString(body.general_notes);
  if (body.state !== undefined) patch.state = sanitizeString(body.state);

  const updateResult = dbUpdate('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id, patch);
  const updatedAgenda = (updateResult && updateResult.updated) ? updateResult.updated : (updateResult || Object.assign({}, existing, patch));
  auditLog(session.user_id, 'UPDATE', 'OTHER_AGENDAS', body.other_agenda_id, existing, updatedAgenda, 'OK');

  let emailSummary = null;
  if (patch.state === 'APPROVED') {
    emailSummary = sendOtherAgendaNotifications(updatedAgenda);
    if (emailSummary && emailSummary.sentCount > 0) {
      dbUpdate('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id, {
        email_sent_count: (existing.email_sent_count || 0) + emailSummary.sentCount,
        updated_date: new Date().toISOString(),
      });
    }
  }

  return { ok: true, data: updatedAgenda, emailSummary: emailSummary };
}

function handleApproveOtherAgenda(body) {
  const session = requirePermission(body.token, 'OTHER_AGENDA_APPROVE');
  validateRequired(body, ['other_agenda_id']);

  const existing = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id);
  if (!existing) throw new Error('Agenda not found');

  // Hierarchical Approval Validation:
  // - Counselors cannot approve agendas created by themselves or by the Bishop.
  // - Counselors can only approve agendas created by Clerks or Secretaries.
  // - The Bishop (or Admin) can approve agendas created by counselors, clerks, secretaries, or directly self-approve.
  const creatorUser = dbFindOne('USERS', 'user_id', existing.created_by);
  const currentUser = dbFindOne('USERS', 'user_id', session.user_id);

  const isCurrentBishop = (session.role === 'ADMIN') ||
    (currentUser && currentUser.calling && /bishop/i.test(currentUser.calling)) ||
    (session.name && /bishop/i.test(session.name)) ||
    (!currentUser || !currentUser.calling || !/counselor/i.test(currentUser.calling));

  if (!isCurrentBishop) {
    // Current user is a Counselor
    if (existing.created_by === session.user_id) {
      throw new Error('Counselors cannot approve agendas created by themselves. The Bishop must approve.');
    }
    if ((creatorUser && creatorUser.calling && /bishop/i.test(creatorUser.calling)) ||
        (existing.created_by_name && /bishop/i.test(existing.created_by_name))) {
      throw new Error('Counselors cannot approve agendas created by the Bishop.');
    }
    if ((creatorUser && creatorUser.calling && /counselor/i.test(creatorUser.calling)) ||
        (existing.created_by_name && /counselor/i.test(existing.created_by_name))) {
      throw new Error('Agendas created by Bishopric counselors must be approved by the Bishop.');
    }
  }

  const patch = {
    state: 'APPROVED',
    approved_by: session.user_id,
    approved_by_name: session.name,
    approved_date: new Date().toISOString(),
    updated_date: new Date().toISOString(),
  };

  const updateResult = dbUpdate('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id, patch);
  const updatedAgenda = (updateResult && updateResult.updated) ? updateResult.updated : (updateResult || Object.assign({}, existing, patch));

  // Send automated email notifications to all members with assignments / roles unless skipEmails is requested
  let emailSummary = { sentCount: 0, failedCount: 0, errors: [] };
  const shouldSkipEmails = body.skipEmails === true || body.skipEmails === 'true';

  if (!shouldSkipEmails) {
    emailSummary = sendOtherAgendaNotifications(updatedAgenda, body.recipients);
    if (emailSummary && emailSummary.sentCount > 0) {
      dbUpdate('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id, {
        email_sent_count: (existing.email_sent_count || 0) + emailSummary.sentCount,
        updated_date: new Date().toISOString(),
      });
    }
  }

  // Notify the creator if different from approver
  if (existing.created_by && existing.created_by !== session.user_id) {
    const notifyMsg = shouldSkipEmails
      ? `Your agenda for "${existing.title}" on ${existing.date} has been approved by ${session.name}.`
      : `Your agenda for "${existing.title}" on ${existing.date} has been approved by ${session.name}. Automated notification emails have been dispatched.`;
    createNotification(
      existing.created_by,
      'AGENDA_APPROVED',
      'Meeting Agenda Approved',
      notifyMsg,
      { other_agenda_id: body.other_agenda_id }
    );
  }

  auditLog(session.user_id, 'APPROVE', 'OTHER_AGENDAS', body.other_agenda_id, existing, updatedAgenda, 'OK');
  return { ok: true, data: updatedAgenda, emailSummary: emailSummary };
}

function handleSendOtherAgendaEmails(body) {
  const session = requirePermission(body.token, 'OTHER_AGENDA_APPROVE');
  validateRequired(body, ['other_agenda_id']);

  const existing = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id);
  if (!existing) throw new Error('Agenda not found');

  const customRecipients = Array.isArray(body.recipients) ? body.recipients : null;
  const emailSummary = sendOtherAgendaNotifications(existing, customRecipients);
  if (emailSummary && emailSummary.sentCount > 0) {
    dbUpdate('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id, {
      email_sent_count: (existing.email_sent_count || 0) + emailSummary.sentCount,
      updated_date: new Date().toISOString(),
    });
  }

  auditLog(session.user_id, 'SEND_EMAILS', 'OTHER_AGENDAS', body.other_agenda_id, null, { emailSummary }, 'OK');

  return { ok: true, emailSummary: emailSummary };
}

function handleDeleteOtherAgenda(body) {
  const session = requirePermission(body.token, 'OTHER_AGENDA_DELETE');
  validateRequired(body, ['other_agenda_id']);

  const existing = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id);
  if (!existing) throw new Error('Agenda not found');

  dbDelete('OTHER_AGENDAS', 'other_agenda_id', body.other_agenda_id);
  auditLog(session.user_id, 'DELETE', 'OTHER_AGENDAS', body.other_agenda_id, existing, null, 'OK');

  return { ok: true };
}

/**
 * Sends automated HTML notification emails to attendees and assignees for an approved Other Agenda.
 */
function sendOtherAgendaNotifications(agendaInput, customRecipients) {
  let agenda = agendaInput;
  if (!agenda) return { sentCount: 0, details: [] };
  if (agenda.updated && typeof agenda.updated === 'object') {
    agenda = agenda.updated;
  }
  if (typeof agenda === 'string') {
    agenda = dbFindOne('OTHER_AGENDAS', 'other_agenda_id', agenda) || {};
  }

  // Ensure fresh sheet data by invalidating cached members and users
  invalidateSheetCache('MEMBERS_LIST');
  invalidateSheetCache('USERS');

  const allMembers = dbReadAll('MEMBERS_LIST');
  const allUsers = dbReadAll('USERS');

  const stripAllHonorifics = (rawName) => {
    if (!rawName || !String(rawName).trim()) return { baseName: '', detectedTitle: '' };
    let str = String(rawName).trim();
    let highestTitle = '';

    const titleTokensRegex = /\b(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|eld\.|eld|bp\.|bp|pres\.|pres)\b/gi;
    let match;
    while ((match = titleTokensRegex.exec(str)) !== null) {
      const p = match[1].toLowerCase();
      if (p.startsWith('bp') || p.startsWith('bishop')) highestTitle = 'Bishop';
      else if (p.startsWith('pres') && highestTitle !== 'Bishop') highestTitle = 'President';
      else if (p.startsWith('patr') && !['Bishop', 'President'].includes(highestTitle)) highestTitle = 'Patriarch';
      else if (p.startsWith('eld') && !['Bishop', 'President', 'Patriarch'].includes(highestTitle)) highestTitle = 'Elder';
      else if (p.startsWith('sis') && !['Bishop', 'President', 'Patriarch'].includes(highestTitle)) highestTitle = 'Sister';
      else if (p.startsWith('bro') && !highestTitle) highestTitle = 'Brother';
    }

    str = str.replace(/\b(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|eld\.|eld|bp\.|bp|pres\.|pres)\b/gi, ' ').trim();

    if (str.indexOf(',') !== -1) {
      const parts = str.split(',').map(function(p) { return p.trim(); }).filter(Boolean);
      if (parts.length === 2) {
        str = parts[1] + ' ' + parts[0];
      } else {
        str = str.replace(/,/g, ' ');
      }
    }

    const cleanBase = str.replace(/,/g, '').replace(/\s{2,}/g, ' ').trim();
    return { baseName: cleanBase, detectedTitle: highestTitle };
  };

  const tokenizeName = (name) => {
    if (!name) return [];
    return String(name)
      .toLowerCase()
      .replace(/^(brother|sister|elder|bishop|president|patriarch|bro\.|bro|sis\.|sis|eld\.|eld|bp\.|bp|pres\.|pres)\s+/i, '')
      .replace(/[^a-z0-9]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 0 && !/^(brother|sister|elder|bishop|president|patriarch|bro|sis|eld|bp|pres)$/.test(t));
  };

  const namesMatch = (nameA, nameB) => {
    if (!nameA || !nameB) return false;
    const rawA = String(nameA).trim().toLowerCase();
    const rawB = String(nameB).trim().toLowerCase();
    if (rawA === rawB) return true;

    const tokensA = tokenizeName(nameA);
    const tokensB = tokenizeName(nameB);
    if (tokensA.length === 0 || tokensB.length === 0) return false;

    if (tokensA.join(' ') === tokensB.join(' ')) return true;

    const setB = {};
    tokensB.forEach(t => { setB[t] = true; });
    const setA = {};
    tokensA.forEach(t => { setA[t] = true; });

    const intersect = tokensA.filter(t => setB[t]);
    if (tokensA.length >= 2 && tokensB.length >= 2 && intersect.length >= 2) return true;
    if (tokensA.length > 0 && tokensA.every(t => setB[t])) return true;
    if (tokensB.length > 0 && tokensB.every(t => setA[t])) return true;

    if (tokensA.length === 1 && tokensB.includes(tokensA[0]) && tokensA[0].length >= 3) return true;
    if (tokensB.length === 1 && tokensA.includes(tokensB[0]) && tokensB[0].length >= 3) return true;

    return false;
  };

  let assignmentsList = [];
  try {
    if (typeof agenda.assignments === 'string') {
      assignmentsList = JSON.parse(agenda.assignments || '[]');
    } else if (Array.isArray(agenda.assignments)) {
      assignmentsList = agenda.assignments;
    }
  } catch (e) {
    assignmentsList = [];
  }

  let topicsList = [];
  try {
    if (typeof agenda.topics === 'string') {
      topicsList = JSON.parse(agenda.topics || '[]');
    } else if (Array.isArray(agenda.topics)) {
      topicsList = agenda.topics;
    }
  } catch (e) {
    topicsList = [];
  }

  // Helper to extract email regardless of column name casing or spaces (e.g. email, Email, EMAIL, Email Address, E-mail)
  const extractEmailFromObj = (obj) => {
    if (!obj || typeof obj !== 'object') return '';
    for (const key in obj) {
      if (key.trim().toLowerCase().includes('email')) {
        const val = String(obj[key] || '').trim();
        if (val.includes('@')) return val;
      }
    }
    return '';
  };

  const getMemberRecordForName = (name) => {
    if (!name) return null;
    const clean = String(name).trim();

    // 1. Direct ID match if 6-digit or member_id
    for (let i = 0; i < allMembers.length; i++) {
      const m = allMembers[i];
      if ((m.member_id && String(m.member_id).trim() === clean) || (m.members_id && String(m.members_id).trim() === clean)) {
        return m;
      }
    }
    for (let i = 0; i < allUsers.length; i++) {
      const u = allUsers[i];
      if ((u.user_id && String(u.user_id).trim() === clean) || (u.member_id && String(u.member_id).trim() === clean) || (u.members_id && String(u.members_id).trim() === clean)) {
        return u;
      }
    }

    // 2. Name match
    for (let i = 0; i < allMembers.length; i++) {
      const m = allMembers[i];
      if (namesMatch(m.name, clean)) return m;
    }

    for (let i = 0; i < allUsers.length; i++) {
      const u = allUsers[i];
      if (namesMatch(u.name, clean) || namesMatch(u.preferred_name, clean)) return u;
    }

    return null;
  };

  const formatHonorificName = (rawName, memberRecord, genderFallback) => {
    if (!rawName || !String(rawName).trim()) return '';
    const { baseName, detectedTitle } = stripAllHonorifics(rawName);
    if (!baseName) return '';

    let calling = '';
    let gender = genderFallback || '';
    let role = '';
    let priesthoodOffice = '';

    let record = memberRecord;
    if (!record || typeof record === 'string') {
      if (typeof record === 'string') calling = record;
      record = getMemberRecordForName(rawName) || getMemberRecordForName(baseName);
    }

    if (record && typeof record === 'object') {
      if (!calling && record.calling) calling = record.calling;
      if (!gender && record.gender) gender = record.gender;
      if (!role && record.role) role = record.role;
      if (!priesthoodOffice && record.priesthood_office) priesthoodOffice = record.priesthood_office;
    }

    // 1. Calling / Role Priority 1: Bishop (always Bishop, never Brother or Brother Bishop)
    if (
      detectedTitle === 'Bishop' ||
      /bishop/i.test(calling) ||
      /bishop/i.test(priesthoodOffice) ||
      (role === 'BISHOPRIC' && /bishop/i.test(calling)) ||
      baseName.toLowerCase() === 'bishop'
    ) {
      if (baseName.toLowerCase() === 'bishop') {
        const bRec = allMembers.find(m => m.calling && /bishop/i.test(m.calling)) || allUsers.find(u => u.calling && /bishop/i.test(u.calling));
        if (bRec) {
          const { baseName: bName } = stripAllHonorifics(bRec.name || bRec.preferred_name);
          return 'Bishop ' + bName;
        }
        return 'Bishop';
      }
      return 'Bishop ' + baseName;
    }

    // 2. Calling / Role Priority 2: President
    if (
      detectedTitle === 'President' ||
      /stake president|district president|branch president|mission president|temple president|area president/i.test(calling) ||
      /stake presidency|district presidency|branch presidency/i.test(calling)
    ) {
      return 'President ' + baseName;
    }

    // 3. Priesthood Office: Patriarch
    if (detectedTitle === 'Patriarch' || /patriarch/i.test(calling) || /patriarch/i.test(priesthoodOffice)) {
      return 'Patriarch ' + baseName;
    }

    // 4. Calling / Office: Elder
    if (detectedTitle === 'Elder' || /full[- ]time missionary|missionary/i.test(calling)) {
      return 'Elder ' + baseName;
    }

    // 5. Gender / Auxiliary: Sister
    const gUpper = String(gender).toUpperCase();
    const isMale = gUpper === 'M' || gUpper === 'MALE';
    const isFemale = gUpper === 'F' || gUpper === 'FEMALE';
    if (!isMale && (detectedTitle === 'Sister' || isFemale || /relief society|young women/i.test(calling) || /primary president/i.test(calling))) {
      return 'Sister ' + baseName;
    }

    // 6. Default to Brother
    return 'Brother ' + baseName;
  };

  const recipients = {}; // email -> { name, roles: [], assignments: [], isAttendee: boolean }

  if (Array.isArray(customRecipients) && customRecipients.length > 0) {
    customRecipients.forEach(r => {
      const rawEmail = r.email ? String(r.email).trim() : '';
      if (rawEmail && rawEmail.includes('@')) {
        const hName = r.name ? formatHonorificName(String(r.name).trim()) : 'Leader';
        if (!recipients[rawEmail]) {
          recipients[rawEmail] = {
            name: hName,
            roles: Array.isArray(r.roles) ? r.roles : (r.role ? [String(r.role)] : (Array.isArray(r.assignments) ? r.assignments : [])),
            assignments: Array.isArray(r.assignmentsList) ? r.assignmentsList : [],
            isAttendee: Boolean(r.isAttendee)
          };
        } else {
          if (hName.startsWith('Bishop') || hName.startsWith('President')) {
            recipients[rawEmail].name = hName;
          }
          if (Array.isArray(r.roles)) {
            r.roles.forEach(rl => { if (!recipients[rawEmail].roles.includes(rl)) recipients[rawEmail].roles.push(rl); });
          }
          if (Array.isArray(r.assignmentsList)) {
            r.assignmentsList.forEach(asg => recipients[rawEmail].assignments.push(asg));
          }
        }
      }
    });
  } else {
    // 1. Presiding & Conducting Officers
    if (agenda.presiding) {
      const em = getEmailForName(agenda.presiding);
      if (em) {
        const rec = getMemberRecordForName(agenda.presiding);
        const hName = formatHonorificName(agenda.presiding, agenda.presiding_role || rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push(`Presiding Officer (${agenda.presiding_role || 'Presiding'})`);
      }
    }
    if (agenda.conducting) {
      const em = getEmailForName(agenda.conducting);
      if (em) {
        const rec = getMemberRecordForName(agenda.conducting);
        const hName = formatHonorificName(agenda.conducting, agenda.conducting_role || rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push(`Conducting Officer (${agenda.conducting_role || 'Conducting'})`);
      }
    }

    // 2. Check Opening Prayer
    if (agenda.opening_prayer) {
      const em = getEmailForName(agenda.opening_prayer);
      if (em) {
        const rec = getMemberRecordForName(agenda.opening_prayer);
        const hName = formatHonorificName(agenda.opening_prayer, rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push('Opening Prayer');
      }
    }

    // 3. Check Spiritual Thought
    if (agenda.spiritual_thought_by) {
      const em = getEmailForName(agenda.spiritual_thought_by);
      if (em) {
        const rec = getMemberRecordForName(agenda.spiritual_thought_by);
        const hName = formatHonorificName(agenda.spiritual_thought_by, rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push(`Spiritual Thought${agenda.spiritual_thought_topic ? ` (${agenda.spiritual_thought_topic})` : ''}`);
      }
    }

    // 4. Check Closing Remarks
    if (agenda.closing_remarks_by) {
      const em = getEmailForName(agenda.closing_remarks_by);
      if (em) {
        const rec = getMemberRecordForName(agenda.closing_remarks_by);
        const hName = formatHonorificName(agenda.closing_remarks_by, rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push('Closing Remarks');
      }
    }

    // 5. Check Closing Prayer
    if (agenda.closing_prayer) {
      const em = getEmailForName(agenda.closing_prayer);
      if (em) {
        const rec = getMemberRecordForName(agenda.closing_prayer);
        const hName = formatHonorificName(agenda.closing_prayer, rec);
        if (!recipients[em]) recipients[em] = { name: hName, roles: [], assignments: [] };
        recipients[em].roles.push('Closing Prayer');
      }
    }

    // 6. Check Action Items / Assignments
    assignmentsList.forEach(item => {
      const assigneeName = item.assignee || '';
      let email = (item.assignee_email || '').trim();
      if (!email && assigneeName) {
        email = getEmailForName(assigneeName);
      }

      if (email && email.includes('@')) {
        const rec = getMemberRecordForName(assigneeName);
        const hName = formatHonorificName(assigneeName, rec);
        if (!recipients[email]) {
          recipients[email] = { name: hName || 'Ward Leader', roles: [], assignments: [] };
        }
        recipients[email].assignments.push({
          task: item.task || 'Assigned Item',
          dueDate: item.due_date || 'Next Meeting',
          notes: item.notes || '',
        });
      }
    });

    // 7. Check Attendees & Leadership Roll
    let attendeesList = [];
    try {
      if (typeof agenda.attendees === 'string') {
        attendeesList = JSON.parse(agenda.attendees || '[]');
      } else if (Array.isArray(agenda.attendees)) {
        attendeesList = agenda.attendees;
      }
    } catch (e) {
      attendeesList = [];
    }

    attendeesList.forEach(att => {
      if (att.name && att.name.trim()) {
        const attName = att.name.trim();
        let email = (att.email || '').trim();
        if (!email) {
          email = getEmailForName(attName);
        }

        if (email && email.includes('@')) {
          const rec = getMemberRecordForName(attName);
          const hName = formatHonorificName(attName, att.calling || rec);
          if (!recipients[email]) {
            recipients[email] = { name: hName, roles: [], assignments: [], isAttendee: true };
          } else {
            recipients[email].isAttendee = true;
          }
        }
      }
    });
  }

  const meetingTypeLabels = {
    BISHOPRIC_MEETING: 'Bishopric Meeting',
    WARD_COUNCIL: 'Ward Council Meeting',
    WARD_YOUTH_COUNCIL: 'Ward Youth Council Meeting',
    PRESIDENCY_MEETING: 'Presidency Meeting',
    OTHER_MEETING: agenda.meeting_type_other || 'Ward Leadership Meeting',
  };

  const readableType = meetingTypeLabels[agenda.meeting_type] || agenda.title || 'Ward Meeting';
  const meetingTypeHeading = readableType.endsWith('Agenda') ? readableType : `${readableType} Agenda`;
  const wardName = sanitizeString(agenda.ward_branch || (agenda.venue && agenda.venue.includes('Ward') ? agenda.venue : 'OBANTOKO WARD'));

  const displayDateStr = formatDisplayDate(agenda.date);
  const startTimeStr = formatDisplayTime(agenda.start_time);
  const endTimeStr = formatDisplayTime(agenda.end_time);
  const displayTimeStr = startTimeStr && endTimeStr ? `${startTimeStr} - ${endTimeStr}` : (startTimeStr || '07:00 AM');

  const presidingDisplay = formatHonorificName(agenda.presiding, agenda.presiding_role);
  const pRole = sanitizeString(agenda.presiding_role);
  const presidingDisplayFull = (pRole && !presidingDisplay.toLowerCase().includes(pRole.toLowerCase()))
    ? `${presidingDisplay} (${pRole})`
    : (presidingDisplay || 'Bishop');

  const conductingDisplay = formatHonorificName(agenda.conducting, agenda.conducting_role);
  const cRole = sanitizeString(agenda.conducting_role);
  const conductingDisplayFull = (cRole && !conductingDisplay.toLowerCase().includes(cRole.toLowerCase()))
    ? `${conductingDisplay} (${cRole})`
    : (conductingDisplay || 'Conducting Officer');

  let sentCount = 0;
  const sentDetails = [];

  Object.entries(recipients).forEach(([email, data]) => {
    const recipientFormattedName = formatHonorificName(data.name);
    const subject = `[${meetingTypeHeading}] ${displayDateStr}`;
    
    let rolesHtml = '';
    if (data.roles.length > 0) {
      rolesHtml = `
        <div style="margin-bottom: 16px; padding: 14px; background-color: #f0fdf4; border-left: 4px solid #16a34a; border-radius: 6px;">
          <h4 style="margin: 0 0 6px 0; color: #166534; font-size: 14px;">Your Meeting Assignment(s):</h4>
          <ul style="margin: 0; padding-left: 20px; color: #14532d; font-size: 13px;">
            ${data.roles.map(r => `<li><strong>${r}</strong></li>`).join('')}
          </ul>
        </div>
      `;
    }

    let assignmentsHtml = '';
    if (data.assignments.length > 0) {
      assignmentsHtml = `
        <div style="margin-bottom: 16px; padding: 14px; background-color: #eff6ff; border-left: 4px solid #2563eb; border-radius: 6px;">
          <h4 style="margin: 0 0 8px 0; color: #1e40af; font-size: 14px;">Action Item(s) Assigned to You:</h4>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
            <thead>
              <tr style="background-color: #dbeafe; color: #1e3a8a; text-align: left;">
                <th style="padding: 6px 10px; border: 1px solid #bfdbfe;">Task / Assignment</th>
                <th style="padding: 6px 10px; border: 1px solid #bfdbfe; width: 120px;">Target Due Date</th>
              </tr>
            </thead>
            <tbody>
              ${data.assignments.map(a => `
                <tr style="background-color: #ffffff;">
                  <td style="padding: 8px 10px; border: 1px solid #bfdbfe; color: #1e293b;">
                    <strong>${a.task}</strong>
                    ${a.notes ? `<div style="font-size: 11px; color: #64748b; margin-top: 2px;">${a.notes}</div>` : ''}
                  </td>
                  <td style="padding: 8px 10px; border: 1px solid #bfdbfe; color: #1e40af; font-weight: bold;">
                    ${a.dueDate}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    let topicsHtml = '';
    if (topicsList.length > 0) {
      topicsHtml = `
        <div style="margin-bottom: 16px;">
          <h4 style="margin: 0 0 8px 0; color: #334155; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;">Agenda Discussion Topics:</h4>
          <ol style="margin: 0; padding-left: 20px; color: #475569; font-size: 13px;">
            ${topicsList.map(t => `
              <li style="margin-bottom: 6px;">
                <strong>${t.title || 'Discussion Item'}</strong> 
                ${t.presenter ? `<span style="color: #64748b;">(Lead: ${formatHonorificName(t.presenter)})</span>` : ''}
                ${t.minutes ? `<span style="color: #94a3b8; font-size: 11px;">— ${t.minutes} mins</span>` : ''}
                ${t.notes ? `<div style="font-size: 12px; color: #64748b; margin-top: 2px;">${t.notes}</div>` : ''}
              </li>
            `).join('')}
          </ol>
        </div>
      `;
    }

    const htmlBody = `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"></head>
      <body style="font-family: Arial, sans-serif; line-height: 1.5; color: #1e293b; background-color: #f8fafc; margin: 0; padding: 20px;">
        <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
          
          <div style="background-color: #1e3a8a; padding: 18px; text-align: center; color: #ffffff;">
            <div style="font-size: 18px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 2px;">
              ${wardName}
            </div>
            <div style="font-size: 14px; font-weight: 700; color: #93c5fd;">
              ${meetingTypeHeading}
            </div>
          </div>

          <div style="padding: 24px;">
            <p style="font-size: 15px; margin-top: 0;">Dear <strong>${recipientFormattedName}</strong>,</p>
            <p style="font-size: 14px; color: #475569;">
              This is to provide you with the official meeting agenda and assignments for the upcoming <strong>${readableType}</strong>:
            </p>

            <table style="width: 100%; margin: 16px 0; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 13px;">
              <tr>
                <td style="padding: 8px 12px; font-weight: bold; width: 120px; color: #64748b;">📅 Date:</td>
                <td style="padding: 8px 12px; color: #0f172a; font-weight: bold;">${displayDateStr}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; font-weight: bold; color: #64748b;">⏰ Time:</td>
                <td style="padding: 8px 12px; color: #0f172a;">${displayTimeStr}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; font-weight: bold; color: #64748b;">📍 Venue:</td>
                <td style="padding: 8px 12px; color: #0f172a;">${agenda.venue || "Bishop's Office / Council Room"}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; font-weight: bold; color: #64748b;">👤 Presiding:</td>
                <td style="padding: 8px 12px; color: #0f172a;">${presidingDisplayFull}</td>
              </tr>
              <tr>
                <td style="padding: 8px 12px; font-weight: bold; color: #64748b;">🗣️ Conducting:</td>
                <td style="padding: 8px 12px; color: #0f172a;">${conductingDisplayFull}</td>
              </tr>
            </table>

            ${rolesHtml}
            ${assignmentsHtml}
            ${topicsHtml}

            ${agenda.general_notes ? `
              <div style="margin-top: 16px; padding: 12px; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px;">
                <h5 style="margin: 0 0 4px 0; color: #475569; font-size: 12px; text-transform: uppercase;">Special Notes:</h5>
                <p style="margin: 0; font-size: 13px; color: #334155;">${agenda.general_notes}</p>
              </div>
            ` : ''}

            <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid #e2e8f0; font-size: 13px; color: #64748b; text-align: center;">
              <p style="margin: 0 0 4px 0;">Approved by <strong>${formatHonorificName(agenda.approved_by_name) || 'Bishopric'}</strong> on ${agenda.approved_date ? formatDisplayDate(agenda.approved_date) : 'Record'}.</p>
              <p style="margin: 0; font-size: 11px;">Thank you for your dedicated service and commitment to the Lord's work.</p>
            </div>
          </div>

        </div>
      </body>
      </html>
    `;

    const plainText = `
${meetingTypeHeading}
Ward: ${wardName}
Date: ${displayDateStr}
Time: ${displayTimeStr}
Venue: ${agenda.venue || "Bishop's Office"}
Presiding: ${presidingDisplayFull}
Conducting: ${conductingDisplayFull}

Dear ${recipientFormattedName},
Please review your assignments and meeting details for the upcoming ${readableType}.
Approved by ${formatHonorificName(agenda.approved_by_name) || 'Bishopric'}.
    `.trim();

    const success = sendEmail(email, subject, plainText, { html: htmlBody });
    if (success) {
      sentCount++;
      sentDetails.push({ email: email, name: recipientFormattedName });
    }
  });

  return { sentCount: sentCount, details: sentDetails };
}

/**
 * One-Click Authorization & Email Permissions Test for Google Apps Script.
 * Select this function from the function dropdown in Apps Script and click "Run":
 * 1. Google will prompt: "Authorization required" -> Click "Review Permissions" -> Choose account -> "Advanced" -> "Go to SM Planner (unsafe)" -> "Allow".
 * 2. It will send a test email to your account and output status in the Apps Script Execution Log.
 */
function testEmailPermissions() {
  const activeUserEmail = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
  Logger.log('Active user email: ' + activeUserEmail);
  
  if (!activeUserEmail) {
    Logger.log('Could not automatically determine user email. Please check that you are running from the Apps Script editor.');
    return { ok: false, message: 'Email address not found' };
  }

  const subject = 'SM Planner — Email Service Authorization Test';
  const body = 'Hello!\n\nIf you received this message, Google Apps Script MailApp / GmailApp permissions are successfully authorized and ready to send meeting reminders and leadership agendas.';
  const html = '<div style="font-family: Arial, sans-serif; padding: 16px; border: 1px solid #e2e8f0; border-radius: 8px;">' +
    '<h3 style="color: #1e3a8a; margin-top: 0;">SM Planner — Email Authorization Successful</h3>' +
    '<p style="color: #334155;">Google Apps Script email service is fully authorized and functional.</p>' +
    '<p style="font-size: 12px; color: #64748b;">Timestamp: ' + new Date().toISOString() + '</p>' +
    '</div>';

  try {
    MailApp.sendEmail({
      to: activeUserEmail,
      subject: subject,
      body: body,
      htmlBody: html,
      name: 'SM Planner'
    });
    Logger.log('SUCCESS: Email sent via MailApp to ' + activeUserEmail);
    return { ok: true, sentTo: activeUserEmail, method: 'MailApp' };
  } catch (e) {
    Logger.log('MailApp error: ' + e.message + ', trying GmailApp...');
    try {
      GmailApp.sendEmail(activeUserEmail, subject, body, { htmlBody: html, name: 'SM Planner' });
      Logger.log('SUCCESS: Email sent via GmailApp fallback to ' + activeUserEmail);
      return { ok: true, sentTo: activeUserEmail, method: 'GmailApp' };
    } catch (e2) {
      Logger.log('ERROR: Both MailApp and GmailApp failed: ' + e2.message);
      return { ok: false, error: e2.message };
    }
  }
}

/**
 * Diagnostic & Authorization Helper for Google Apps Script.
 * Select this function in the Apps Script editor and click "Run" to:
 * 1. Trigger Google's one-time OAuth email authorization prompt ("Review permissions" -> "Allow").
 * 2. Send a test meeting agenda email to the current logged-in Google account.
 */
function testSendOtherAgendaEmail() {
  const activeUserEmail = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
  Logger.log('Target test recipient email: ' + activeUserEmail);

  if (!activeUserEmail) {
    Logger.log('Could not determine active user email. Sending to default test address.');
  }

  const testAgenda = {
    title: 'Ward Leadership Test Agenda',
    meeting_type: 'WARD_COUNCIL',
    date: Utilities.formatDate(new Date(), getAppTimeZone(), 'yyyy-MM-dd'),
    start_time: '07:30',
    end_time: '08:30',
    venue: "Bishop's Office",
    presiding: 'Bishop',
    conducting: '1st Counselor',
    opening_prayer: 'Test Member',
    spiritual_thought_by: 'Test Leader',
    spiritual_thought_topic: 'Ministering with Love',
    closing_remarks_by: 'Bishop',
    closing_prayer: 'Test Member',
    general_notes: 'This is a test email sent from SM Planner Apps Script to verify email permissions and delivery.',
    topics: [
      { title: 'Welcome and Come, Follow Me Spiritual Foundation', presenter: 'Bishop', minutes: 10, notes: 'Introductory discussion' }
    ],
    assignments: [
      { task: 'Action item delivery test', assignee: 'Test Member', assignee_email: activeUserEmail, due_date: 'Next Sunday', notes: 'Verification test' }
    ]
  };

  const result = sendOtherAgendaNotifications(testAgenda);
  Logger.log('=== TEST RESULT ===');
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}

// ─── Bulletin Push Notifications ─────────────────────────────────────────────

function handleSaveBulletinPushSubscription(body) {
  validateRequired(body, ['endpoint']);
  const endpoint = body.endpoint;
  const subscription = body.subscription || '';
  const preferences = body.preferences || '{}';
  const device = body.device || 'Unknown';
  
  const existing = dbFindOne('BULLETIN_PUSH_SUBSCRIPTIONS', 'endpoint', endpoint);
  if (existing) {
    dbUpdate('BULLETIN_PUSH_SUBSCRIPTIONS', 'endpoint', endpoint, {
      subscription: subscription,
      preferences: preferences,
      device: device,
      updated_at: now(),
    });
  } else {
    dbInsert('BULLETIN_PUSH_SUBSCRIPTIONS', {
      sub_id: generateId('SUB'),
      endpoint: endpoint,
      subscription: subscription,
      preferences: preferences,
      device: device,
      created_at: now(),
      updated_at: now(),
    });
  }

  return { ok: true, message: 'Subscription saved successfully' };
}

function handleGetBulletinPushSettings(params) {
  if (!params.endpoint) return { ok: true, data: null };
  const sub = dbFindOne('BULLETIN_PUSH_SUBSCRIPTIONS', 'endpoint', params.endpoint);
  return { ok: true, data: sub };
}
