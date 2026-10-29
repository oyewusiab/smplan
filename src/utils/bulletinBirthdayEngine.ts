/**
 * Smart Birthday Engine for Weekly Ward Bulletin
 * Parses member records, detects birthdays falling within the Monday-to-Sunday window,
 * and formats celebratory notices.
 */

import { format, parseISO, startOfWeek, addDays } from 'date-fns';
import type { Member, BulletinCelebrant } from '../types';
import { formatHonorificName, getMembersDirectoryRegistry, namesMatch } from './memberTitle';
import { inferGenderFromName } from './genderInference';

export function parseMemberBirthMonthDay(str?: string | null): { month: number; day: number } | null {
  if (!str) return null;
  const s = String(str).trim();
  if (!s) return null;

  // Format: YYYY-MM-DD or MM/DD/YYYY or DD/MM/YYYY or "12 Aug" or "Aug 12"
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
    const p0Month = monthNames.findIndex((m) => parts[0].toLowerCase().startsWith(m));
    const p1Month = monthNames.findIndex((m) => parts[1].toLowerCase().startsWith(m));
    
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

export function getOrdinalSuffix(day: number): string {
  if (day >= 11 && day <= 13) return `${day}th`;
  switch (day % 10) {
    case 1: return `${day}st`;
    case 2: return `${day}nd`;
    case 3: return `${day}rd`;
    default: return `${day}th`;
  }
}

export function formatBirthdayLabel(month: number, day: number): string {
  const monthNames = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
  const mName = monthNames[month - 1] || '';
  return `${mName} ${day}`;
}

export function normalizeBirthdaysString(birthdaysStr?: string, targetDateStr?: string): string {
  if (!birthdaysStr) return '';
  let str = String(birthdaysStr).trim();
  if (!str) return '';

  let month = 9;
  if (targetDateStr) {
    try {
      const parts = targetDateStr.split('-');
      if (parts.length >= 2) {
        const m = parseInt(parts[1], 10);
        if (!isNaN(m) && m >= 1 && m <= 12) month = m;
      }
    } catch {}
  }

  const monthNames = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
  const mName = monthNames[month - 1] || 'Sept.';

  // Convert (8) or (11) to (Sept. 8) or (Sept. 11)
  str = str.replace(/\((\d{1,2})\)/g, `(${mName} $1)`);

  return str;
}

export function getBirthdaysForWeek(
  members: Member[],
  sundayDateStr: string
): { celebrants: BulletinCelebrant[]; formattedString: string } {
  if (!sundayDateStr) return { celebrants: [], formattedString: '' };

  let sunday: Date;
  try {
    sunday = parseISO(sundayDateStr);
  } catch {
    sunday = new Date(sundayDateStr);
  }

  if (isNaN(sunday.getTime())) return { celebrants: [], formattedString: '' };

  // Monday = startOfWeek(sunday, { weekStartsOn: 1 })
  const monday = startOfWeek(sunday, { weekStartsOn: 1 });
  const weekDays: { month: number; day: number; dateStr: string }[] = [];

  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i);
    weekDays.push({
      month: d.getMonth() + 1,
      day: d.getDate(),
      dateStr: format(d, 'yyyy-MM-dd'),
    });
  }

  const celebrants: BulletinCelebrant[] = [];

  members.forEach((m) => {
    if (!m || !m.name) return;

    let bDateStr = (m as any).birthdate || (m as any).dob || '';
    if (!bDateStr && m.notes) {
      const match = m.notes.match(/(?:dob|birth(?:day|date)?|born)[:\s]*([0-9A-Za-z\/\-\.\s]+)/i);
      if (match) bDateStr = match[1].trim();
    }

    if (bDateStr) {
      const parsed = parseMemberBirthMonthDay(bDateStr);
      if (parsed) {
        const matchDay = weekDays.find((w) => w.month === parsed.month && w.day === parsed.day);
        if (matchDay) {
          const rawName = m.name.trim();
          const honorificName = formatHonorificName(rawName, m, m.gender);
          const dayLabel = formatBirthdayLabel(parsed.month, parsed.day);
          celebrants.push({
            name: honorificName,
            day: parsed.day,
            dateStr: matchDay.dateStr,
            phone: m.phone || '',
            email: m.email || '',
            birth_date: dayLabel,
            formatted: `🎂 ${honorificName} (${dayLabel})`,
            member_id: m.member_id || m.members_id || '',
            age: m.age,
            organisation: m.organisation,
            gender: m.gender,
          });
        }
      }
    }
  });

  celebrants.sort((a, b) => {
    const idxA = weekDays.findIndex((w) => w.dateStr === a.dateStr);
    const idxB = weekDays.findIndex((w) => w.dateStr === b.dateStr);
    const wA = idxA !== -1 ? idxA : a.day;
    const wB = idxB !== -1 ? idxB : b.day;
    if (wA !== wB) return wA - wB;
    return (a.name || '').localeCompare(b.name || '');
  });
  const formattedString = celebrants.map((c) => c.formatted).join('   ');

  return { celebrants, formattedString };
}

/**
 * Format Nigerian or international phone numbers to standard wa.me format (e.g. 2348033333333)
 */
export function cleanPhoneNumberForWhatsApp(rawPhone: string): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    // Nigerian standard 080..., 070..., 090..., 081... -> prepend 234 and remove leading 0
    digits = '234' + digits.slice(1);
  } else if (digits.length === 10 && !digits.startsWith('234')) {
    digits = '234' + digits;
  }
  return digits;
}

/**
 * Generate Direct WhatsApp Birthday Greeting link
 */
export function buildWhatsAppBirthdayGreetingUrl(phone: string, celebrantName: string, unitName?: string, customMessage?: string): string {
  const cleanPhone = cleanPhoneNumberForWhatsApp(phone);
  const greeting = customMessage
    ? customMessage
    : `Happy Birthday ${celebrantName}! 🎂🎉 The Bishopric and members of ${unitName || 'our Ward'} wish you the Lord's richest blessings, joy, and peace in this new year of your life!`;
  
  if (cleanPhone) {
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(greeting)}`;
  }
  return `https://wa.me/?text=${encodeURIComponent(greeting)}`;
}

/**
 * Generate SMS link (supports iOS and Android/desktop formats)
 */
export function buildSmsBirthdayGreetingUrl(phone: string, message: string): string {
  const cleanPhone = (phone || '').replace(/[^0-9+]/g, '');
  const isIos = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent);
  const separator = isIos ? '&' : '?';
  if (cleanPhone) {
    return `sms:${cleanPhone}${separator}body=${encodeURIComponent(message)}`;
  }
  return `sms:${separator}body=${encodeURIComponent(message)}`;
}

/**
 * Generate Mailto link with encoded subject and body
 */
export function buildMailtoBirthdayGreetingUrl(email: string, subject: string, body: string): string {
  const encodedSubj = encodeURIComponent(subject);
  const encodedBody = encodeURIComponent(body);
  return `mailto:${email || ''}?subject=${encodedSubj}&body=${encodedBody}`;
}

/**
 * Parse celebrant names from text strings like "🎂 Akande, Babatunde Adewale (Sept. 11)   Sister Mary (Aug 15)"
 * Optionally matches against member list to attach phone & email.
 */
export function parseCelebrantsFromText(
  birthdaysText?: string,
  members?: Member[],
  targetDateStr?: string
): BulletinCelebrant[] {
  if (!birthdaysText) return [];
  const normalized = normalizeBirthdaysString(birthdaysText, targetDateStr);
  const items = normalized.split(/[\n,]| {3,}|🎂/).map((s) => s.trim()).filter(Boolean);

  return items.map((raw) => {
    // raw e.g. "Akande, Babatunde Adewale (Sept. 11)" or "Brother Samuel Ade (Sept. 28)"
    let name = raw;
    let dayLabel = '';
    const match = raw.match(/^(.*?)(?:\s*\(([^)]+)\))?$/);
    if (match) {
      name = (match[1] || '').trim().replace(/^🎂\s*/, '');
      dayLabel = (match[2] || '').trim();
    }

    let phone = '';
    let email = '';
    let gender = '';
    let organisation = '';
    let age: number | undefined = undefined;
    let memberId = '';

    const list = members && members.length > 0 ? members : getMembersDirectoryRegistry();
    if (list && list.length > 0 && name) {
      const lowerName = name.toLowerCase().replace(/^(brother|sister|bro\.|sis\.|elder|bishop|president)\s+/i, '').trim();
      const matched = list.find((m) => {
        const mLower = (m.name || '').toLowerCase();
        return mLower.includes(lowerName) || lowerName.includes(mLower) || namesMatch(m.name, name);
      });
      if (matched) {
        phone = matched.phone || '';
        email = matched.email || '';
        gender = matched.gender || '';
        organisation = matched.organisation || '';
        age = matched.age;
        memberId = matched.member_id || matched.members_id || '';
        name = formatHonorificName(name, matched, matched.gender);
        if (!dayLabel) {
          const bDateStr = (matched as any).birthdate || (matched as any).dob || '';
          if (bDateStr) {
            const parsed = parseMemberBirthMonthDay(bDateStr);
            if (parsed) {
              dayLabel = formatBirthdayLabel(parsed.month, parsed.day);
            }
          }
        }
      }
    }

    return {
      name: name || raw,
      phone,
      email,
      formatted: `🎂 ${name}${dayLabel ? ` (${dayLabel})` : ''}`,
      birth_date: dayLabel,
      gender,
      organisation,
      age,
      member_id: memberId,
    };
  });
}

/**
 * Robust formatter for displaying a celebrant's badge label
 * e.g. "Akande, Babatunde Adewale (Sept. 11)"
 */
export function formatCelebrantDisplayName(
  celebrant: BulletinCelebrant | string,
  targetDateStr?: string,
  members?: Member[]
): string {
  if (!celebrant) return '';

  const memList = members && members.length > 0 ? members : getMembersDirectoryRegistry();

  if (typeof celebrant === 'string') {
    let s = celebrant.replace(/^🎂\s*/, '').trim();
    // If it already has (Month Day) or (Day)
    const parenMatch = s.match(/^(.*?)\s*\(([^)]+)\)$/);
    if (parenMatch) {
      const bName = parenMatch[1].trim();
      const dLabel = normalizeBirthdaysString(`(${parenMatch[2].trim()})`, targetDateStr).replace(/^\(|\)$/g, '');
      const matched = memList.find((mem) => namesMatch(mem.name, bName));
      const formattedTitle = formatHonorificName(bName, matched, matched?.gender);
      return `${formattedTitle} (${dLabel})`;
    }
    // If bare name, try to look up member birthdate
    if (memList.length > 0) {
      const matched = memList.find((mem) => namesMatch(mem.name, s));
      if (matched) {
        const bDate = (matched as any).birthdate || (matched as any).dob;
        const parsed = parseMemberBirthMonthDay(bDate);
        const formattedTitle = formatHonorificName(s, matched, matched.gender);
        if (parsed) {
          return `${formattedTitle} (${formatBirthdayLabel(parsed.month, parsed.day)})`;
        }
        return formattedTitle;
      }
    }
    return s;
  }

  // BulletinCelebrant object
  let rawName = (celebrant.name || '').replace(/^🎂\s*/, '').trim();
  let bDate = (celebrant.birth_date || '').trim();
  let gender = celebrant.gender;
  let organisation = celebrant.organisation;
  let memberId = celebrant.member_id;

  const parenMatch = rawName.match(/^(.*?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    rawName = parenMatch[1].trim();
    if (!bDate) bDate = parenMatch[2].trim();
  }

  const matchedMem = memList.find((mem) =>
    (memberId && (mem.member_id === memberId || mem.members_id === memberId)) ||
    namesMatch(mem.name, rawName)
  );

  if (matchedMem) {
    if (!gender && matchedMem.gender) gender = matchedMem.gender;
    if (!organisation && matchedMem.organisation) organisation = matchedMem.organisation;
    if (!memberId && (matchedMem.member_id || matchedMem.members_id)) memberId = matchedMem.member_id || matchedMem.members_id;
  }

  if (!gender) {
    gender = inferGenderFromName(rawName) || undefined;
  }
  if (!organisation && gender === 'F') {
    organisation = 'Relief Society';
  }

  const name = formatHonorificName(
    rawName,
    { gender, organisation, member_id: memberId },
    gender
  );

  // If birth_date property is present
  if (bDate) {
    bDate = bDate.replace(/^\(|\)$/g, '').trim();
    if (/^\d{1,2}$/.test(bDate)) {
      bDate = normalizeBirthdaysString(`(${bDate})`, targetDateStr).replace(/^\(|\)$/g, '');
    } else {
      const parsed = parseMemberBirthMonthDay(bDate);
      if (parsed) {
        bDate = formatBirthdayLabel(parsed.month, parsed.day);
      }
    }
    return `${name} (${bDate})`;
  }

  // If dateStr property is present (e.g. 2026-09-11)
  if (celebrant.dateStr) {
    try {
      const parts = celebrant.dateStr.split('-');
      if (parts.length === 3) {
        const m = parseInt(parts[1], 10);
        const d = parseInt(parts[2], 10);
        if (!isNaN(m) && !isNaN(d) && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          return `${name} (${formatBirthdayLabel(m, d)})`;
        }
      }
    } catch {}
  }

  // If day number is present
  if (celebrant.day && targetDateStr) {
    try {
      const parts = targetDateStr.split('-');
      if (parts.length >= 2) {
        const m = parseInt(parts[1], 10);
        if (!isNaN(m) && m >= 1 && m <= 12) {
          return `${name} (${formatBirthdayLabel(m, celebrant.day)})`;
        }
      }
    } catch {}
  }

  // Try member lookup as fallback
  if (matchedMem) {
    const mBDate = (matchedMem as any).birthdate || (matchedMem as any).dob;
    const parsed = parseMemberBirthMonthDay(mBDate);
    if (parsed) {
      return `${name} (${formatBirthdayLabel(parsed.month, parsed.day)})`;
    }
  }

  return name;
}

/**
 * Detect if a celebrant's birthday falls specifically on TODAY's calendar date
 */
export function isCelebrantBirthdayToday(
  celebrant: BulletinCelebrant | string,
  targetDateStr?: string
): boolean {
  if (!celebrant) return false;
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();

  // 1. If BulletinCelebrant object with dateStr
  if (typeof celebrant === 'object') {
    if (celebrant.dateStr) {
      try {
        const p = parseISO(celebrant.dateStr);
        if (!isNaN(p.getTime()) && p.getMonth() + 1 === currentMonth && p.getDate() === currentDay) {
          return true;
        }
      } catch {}
    }
    if (celebrant.day && celebrant.day === currentDay) {
      if (celebrant.birth_date) {
        const parsed = parseMemberBirthMonthDay(celebrant.birth_date);
        if (parsed && parsed.month === currentMonth && parsed.day === currentDay) {
          return true;
        }
      }
      if (targetDateStr) {
        try {
          const tParts = targetDateStr.split('-');
          if (tParts.length >= 2 && parseInt(tParts[1], 10) === currentMonth) {
            return true;
          }
        } catch {}
      }
    }
  }

  // 2. Parse from text string or celebrant name/birth_date
  const text = typeof celebrant === 'string'
    ? celebrant
    : `${celebrant.name || ''} ${celebrant.birth_date || ''}`;

  const parenMatch = text.match(/\(([^)]+)\)/);
  const toCheck = parenMatch ? parenMatch[1] : text;

  const parsed = parseMemberBirthMonthDay(toCheck);
  if (parsed) {
    return parsed.month === currentMonth && parsed.day === currentDay;
  }

  // 3. Just a day number e.g. "(14)"
  const dayMatch = toCheck.match(/\b(\d{1,2})\b/);
  if (dayMatch) {
    const dNum = parseInt(dayMatch[1], 10);
    if (dNum === currentDay) {
      if (targetDateStr) {
        try {
          const tParts = targetDateStr.split('-');
          if (tParts.length >= 2 && parseInt(tParts[1], 10) === currentMonth) {
            return true;
          }
        } catch {}
      } else {
        return true;
      }
    }
  }

  return false;
}

/**
 * Safely parses the month and day from a celebrant record or text string
 */
export function getCelebrantMonthDay(
  celebrant: BulletinCelebrant | string,
  targetSundayDateStr?: string
): { month: number; day: number } | null {
  if (!celebrant) return null;
  if (typeof celebrant === 'object') {
    if (celebrant.dateStr) {
      const parts = celebrant.dateStr.split('-');
      if (parts.length === 3) {
        const m = parseInt(parts[1], 10);
        const d = parseInt(parts[2], 10);
        if (!isNaN(m) && !isNaN(d)) return { month: m, day: d };
      }
    }
    if (celebrant.birth_date) {
      const parsed = parseMemberBirthMonthDay(celebrant.birth_date);
      if (parsed) return parsed;
    }
  }

  const text = typeof celebrant === 'string'
    ? celebrant
    : `${celebrant.name || ''} ${celebrant.birth_date || ''}`;

  const parenMatch = text.match(/\(([^)]+)\)/);
  if (parenMatch) {
    const parsed = parseMemberBirthMonthDay(parenMatch[1]);
    if (parsed) return parsed;
  }

  const rawParsed = parseMemberBirthMonthDay(text);
  if (rawParsed) return rawParsed;

  return null;
}

/**
 * Accurately sorts celebrants chronologically across the Monday-to-Sunday calendar window
 * of the bulletin week, correctly handling weeks that combine two months (e.g. Sept 28 - Oct 4).
 */
export function sortCelebrantsChronologically(
  celebrants: (BulletinCelebrant | string)[],
  targetSundayDateStr?: string
): BulletinCelebrant[] {
  if (!Array.isArray(celebrants) || celebrants.length <= 1) {
    return (celebrants || []).map((c) => (typeof c === 'string' ? { name: c } : c));
  }

  const weekDays: { index: number; month: number; day: number; dateStr: string }[] = [];
  if (targetSundayDateStr) {
    try {
      const sunday = parseISO(targetSundayDateStr);
      if (!isNaN(sunday.getTime())) {
        const monday = startOfWeek(sunday, { weekStartsOn: 1 });
        for (let i = 0; i < 7; i++) {
          const d = addDays(monday, i);
          weekDays.push({
            index: i,
            month: d.getMonth() + 1,
            day: d.getDate(),
            dateStr: format(d, 'yyyy-MM-dd'),
          });
        }
      }
    } catch {}
  }

  const normalized: BulletinCelebrant[] = celebrants.map((c) => (typeof c === 'string' ? { name: c } : c));

  return [...normalized].sort((a, b) => {
    const mdA = getCelebrantMonthDay(a, targetSundayDateStr);
    const mdB = getCelebrantMonthDay(b, targetSundayDateStr);

    let weightA = 999;
    let weightB = 999;

    if (mdA) {
      const wIdx = weekDays.findIndex((w) => w.month === mdA.month && w.day === mdA.day);
      weightA = wIdx !== -1 ? wIdx : mdA.month * 32 + mdA.day;
    }
    if (mdB) {
      const wIdx = weekDays.findIndex((w) => w.month === mdB.month && w.day === mdB.day);
      weightB = wIdx !== -1 ? wIdx : mdB.month * 32 + mdB.day;
    }

    if (weightA !== weightB) {
      return weightA - weightB;
    }

    const nameA = a.name || '';
    const nameB = b.name || '';
    return nameA.localeCompare(nameB);
  });
}

export interface CelebrantShareData {
  name: string;
  birthDate?: string;
  dateStr?: string;
  unitName?: string;
  age?: number;
  organisation?: string;
  gender?: string;
  phone?: string;
  email?: string;
  member_id?: string;
}

export function encodeCelebrantToken(data: CelebrantShareData): string {
  try {
    const json = JSON.stringify(data);
    if (typeof window !== 'undefined' && window.btoa) {
      return btoa(encodeURIComponent(json));
    }
    return Buffer.from(encodeURIComponent(json)).toString('base64');
  } catch {
    return '';
  }
}

export function decodeCelebrantToken(token: string): CelebrantShareData | null {
  try {
    if (!token) return null;
    let decoded = '';
    const rawBase64 = token.replace(/ /g, '+');
    if (typeof window !== 'undefined' && window.atob) {
      try {
        decoded = decodeURIComponent(atob(rawBase64));
      } catch {
        decoded = atob(rawBase64);
      }
    } else {
      try {
        decoded = decodeURIComponent(Buffer.from(rawBase64, 'base64').toString('utf8'));
      } catch {
        decoded = Buffer.from(rawBase64, 'base64').toString('utf8');
      }
    }
    const parsed = JSON.parse(decoded);
    return {
      name: parsed.name || parsed.n || '',
      birthDate: parsed.birthDate || parsed.b || undefined,
      dateStr: parsed.dateStr || parsed.d || undefined,
      unitName: parsed.unitName || parsed.u || parsed.w || undefined,
      age: parsed.age !== undefined ? parsed.age : (parsed.a !== undefined ? parsed.a : undefined),
      organisation: parsed.organisation || parsed.organization || parsed.org || parsed.o || undefined,
      gender: parsed.gender || parsed.g || undefined,
      phone: parsed.phone || parsed.p || undefined,
      email: parsed.email || parsed.e || undefined,
      member_id: parsed.member_id || parsed.id || parsed.m || undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Extracts primary LDS auxiliary organization to keep URL short and clean.
 * e.g. "Relief Society, Adult Sunday School" -> "Relief Society"
 *      "Young Women 12-18, Course 13" -> "Young Women"
 *      "Primary (Valiant 9)" -> "Primary"
 */
export function getPrimaryAuxiliary(org?: string): string {
  if (!org) return '';
  const o = org.toLowerCase();
  if (o.includes('primary') || o.includes('nursery') || o.includes('sunbeam')) return 'Primary';
  if (o.includes('young women') || o.includes('yw')) return 'Young Women';
  if (o.includes('young men') || o.includes('ym') || o.includes('aaronic')) return 'Young Men';
  if (o.includes('relief society')) return 'Relief Society';
  if (o.includes('elders quorum')) return 'Elders Quorum';
  return org.split(',')[0].trim();
}

/**
 * Generates a clean, concise personalized celebration link (~100 characters)
 * instead of the bloated 700+ character link, ensuring identical rendering and functionality.
 */
export function generateCelebrantShareUrl(
  celebrant: BulletinCelebrant,
  unitName: string = 'Ward',
  bulletinDate?: string
): string {
  const memList = getMembersDirectoryRegistry();
  const rawName = (celebrant.name || '').replace(/\s*\([^)]+\)$/, '').trim();
  let gender = celebrant.gender;
  let organisation = celebrant.organisation;
  let age = celebrant.age;
  let memberId = celebrant.member_id;
  let phone = celebrant.phone;
  let email = celebrant.email;

  if ((!gender || !organisation || !memberId) && memList.length > 0) {
    const matched = memList.find((m) =>
      (memberId && (m.member_id === memberId || m.members_id === memberId)) ||
      namesMatch(m.name, rawName)
    );
    if (matched) {
      if (!gender && matched.gender) gender = matched.gender;
      if (!organisation && matched.organisation) organisation = matched.organisation;
      if (age === undefined && matched.age !== undefined) age = matched.age;
      if (!memberId && (matched.member_id || matched.members_id)) memberId = matched.member_id || matched.members_id;
      if (!phone && matched.phone) phone = matched.phone;
      if (!email && matched.email) email = matched.email;
    }
  }

  if (!gender) {
    gender = inferGenderFromName(rawName) || undefined;
  }
  if (!organisation && gender === 'F') {
    organisation = 'Relief Society';
  }

  const titleName = formatHonorificName(
    rawName,
    {
      gender,
      organisation,
      member_id: memberId,
    },
    gender
  );

  const origin = typeof window !== 'undefined' && window.location.origin
    ? window.location.origin
    : 'https://smplans.online';

  const params = new URLSearchParams();
  const finalName = titleName || rawName;
  if (finalName) params.set('name', finalName);
  if (gender) {
    params.set('g', gender);
    params.set('gender', gender);
  }
  if (memberId) params.set('id', memberId);
  if (age !== undefined) params.set('age', String(age));
  const primaryOrg = getPrimaryAuxiliary(organisation);
  if (primaryOrg) params.set('org', primaryOrg);
  if (celebrant.birth_date) params.set('bdate', celebrant.birth_date);
  if (celebrant.dateStr || bulletinDate) params.set('date', celebrant.dateStr || bulletinDate || '');

  return `${origin}/celebrant?${params.toString()}`;
}

