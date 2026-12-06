'use strict';

/**
 * local.js — the deterministic, dependency-free dialogue brain.
 *
 * This is the fallback brain used when no LLM API key is configured, and the
 * brain used for local tests and demo rehearsals. It is a small bilingual
 * (English / Chinese) state machine: it parses party size, date, time, name
 * and phone out of the caller's words, walks the booking / modify / cancel /
 * waitlist flows one question at a time, and calls the same tools the LLM
 * path uses. Because it has no randomness and no network calls, the same
 * dialogue script always produces the same reservation book — which is what
 * makes the scripted-call tests meaningful.
 *
 * The LLM brains (openai.js, anthropic.js) are preferred in production; the
 * local brain exists so the project runs and can be judged end-to-end with
 * zero API keys.
 */

const tools = require('../tools');

const CN_NUMERALS = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** Parse a Chinese number word for 1-12: 十, 十一, 十二, or a single digit. */
function parseCnNum(s) {
  if (!s) return null;
  if (s === '十') return 10;
  if (s.length === 2 && s[0] === '十') return 10 + (CN_NUMERALS[s[1]] ?? 0);
  if (s.length === 1) return CN_NUMERALS[s] ?? null;
  return null;
}
const EN_DIGIT_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9,
};
const WEEKDAYS_EN = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WEEKDAYS_ZH = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
const MONTHS_EN = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

const R = {
  en: {
    greeting: 'Hello, thank you for calling Golden Dumpling House. Would you like to book a table, or can I help with something else?',
    askParty: 'Of course. How many people will be dining?',
    askPartyClarify: 'Just to be sure — is that {a} people, or {b}?',
    askPartyRough: 'No problem — about how many people? A rough number is fine.',
    askDate: 'What date would you like? For example, tomorrow, or Saturday.',
    askTime: 'And what time? We seat guests from 11 in the morning until 8:30 in the evening.',
    askName: 'Lovely. I have a table for {n} on {date} at {time}. May I have your name for the reservation?',
    askPhone: 'Thanks, {name}. And a phone number where we can text your confirmation?',
    confirmBook: 'Just to confirm: a table for {n} on {date} at {time}, under the name {name}. Shall I book it?',
    booked: 'All booked! Reservation {id} is confirmed for {n} people on {date} at {time}. I have texted the confirmation to {phone}. We look forward to seeing you at Golden Dumpling House!',
    bookedNoSms: 'All booked! Reservation {id} is confirmed for {n} people on {date} at {time}. We look forward to seeing you at Golden Dumpling House!',
    noTable: "I'm sorry, we're fully booked at {time} on {date}. The closest open times are {slots}. Would any of those work, or shall I put you on the waitlist?",
    askSlotChoice: 'Which one would you like — {slots}? Or I can put you on the waitlist for {time}.',
    waitlistConfirm: "You're on the waitlist for {n} people on {date} around {time}. We'll call you the moment a table opens up.",
    askPhoneForLookup: 'Sure. What phone number did you book with?',
    askWhichBooking: 'I found {count} reservations under that number: {list}. Which one do you mean?',
    askWhatChange: 'What would you like to change — the date, the time, or the party size?',
    confirmModify: 'Just to confirm: move it to {n} people on {date} at {time}?',
    modified: 'Done! Your reservation {id} is now for {n} people on {date} at {time}.',
    confirmCancel: 'Just to confirm — you would like to cancel the reservation for {n} people on {date} at {time}?',
    cancelled: 'Cancelled. Your reservation {id} for {date} at {time} is cancelled. We hope to see you another time!',
    notFound: "I'm sorry, I couldn't find a reservation under that number. Could you check the number, or the name on the booking?",
    hours: "We're open every day from 11 in the morning until 10 at night. The last seating is 8:30 in the evening.",
    address: "You'll find us at 88 Dumpling Lane, Chinatown, San Francisco. We're two blocks from the Dragon Gate.",
    menu: 'Our specialties are pork and chive dumplings, shrimp har gow, hand-pulled noodles, and hot and sour soup. We also have a full vegetarian menu.',
    vegetarian: 'Yes, we do! We have vegetarian mushroom dumplings, spinach dumplings, and a full vegetarian menu. Just mention it when you book so the kitchen can prepare.',
    fallback: "Sorry, I didn't catch that. I can book a table, change or cancel a reservation, or answer questions about our hours, address, and menu. What would you like to do?",
    silence: 'Are you still there? I can book a table, change a reservation, or answer questions about the restaurant.',
    goodbye: 'Thank you for calling Golden Dumpling House. Have a wonderful day!',
    tooLarge: "For parties over 12, please call the restaurant directly so we can arrange the private room. Our number is +1 (415) 555-0132.",
    cancelledBooking: 'No problem, I have cancelled that. Is there anything else I can help with?',
  },
  zh: {
    greeting: '您好，感谢致电金饺子馆。请问您想订位，还是有其他问题？',
    askParty: '好的，请问几位用餐？',
    askPartyClarify: '确认一下，是 {a} 位还是 {b} 位？',
    askPartyRough: '没关系，大概几位？说个大概人数就可以。',
    askDate: '请问想订哪一天？比如明天，或者星期六。',
    askTime: '几点呢？我们每天上午 11 点到晚上 8 点半都可以入座。',
    askName: '好的，{date} {time}，{n} 位的桌子有了。请问贵姓，怎么称呼？',
    askPhone: '谢谢，{name}。请留一个手机号，我们把确认短信发给您。',
    confirmBook: '跟您确认一下：{date} {time}，{n} 位，预订人 {name}。帮您订下吗？',
    booked: '订好了！预订号 {id}，{date} {time}，{n} 位，已确认。确认短信已发到 {phone}。期待您的光临！',
    bookedNoSms: '订好了！预订号 {id}，{date} {time}，{n} 位，已确认。期待您的光临！',
    noTable: '不好意思，{date} {time} 已经满了。最近的空位是 {slots}。您看哪个时间可以，或者我帮您加入等候名单？',
    askSlotChoice: '您选哪个时间——{slots}？或者我帮您把 {time} 加入等候名单。',
    waitlistConfirm: '好的，您已加入等候名单：{date} {time} 左右，{n} 位。一有空位我们马上打电话通知您。',
    askPhoneForLookup: '好的，请问您预订时留的手机号是多少？',
    askWhichBooking: '这个号码下有 {count} 个预订：{list}。请问是哪一个？',
    askWhatChange: '请问想改什么——日期、时间，还是人数？',
    confirmModify: '跟您确认一下：改到 {date} {time}，{n} 位，对吗？',
    modified: '改好了！预订号 {id}，现在是 {date} {time}，{n} 位。',
    confirmCancel: '跟您确认一下：要取消 {date} {time}、{n} 位的预订吗？',
    cancelled: '已取消。预订号 {id}，{date} {time} 的预订已经取消。希望下次再见！',
    notFound: '不好意思，没查到这个号码下的预订。麻烦您核对一下号码，或者告诉我预订人姓名。',
    hours: '我们每天上午 11 点营业到晚上 10 点，最晚入座时间是晚上 8 点半。',
    address: '我们地址是旧金山唐人街饺子巷 88 号，离龙门牌坊两个街区。',
    menu: '我们的招牌是猪肉韭菜饺、虾饺皇、手工拉面和酸辣汤，也有全套素食菜单。',
    vegetarian: '有的！我们有素食蘑菇饺、菠菜饺和全套素食菜单。订位时说一声，厨房会提前准备。',
    fallback: '不好意思，我没听清。我可以帮您订位、改期、取消预订，也可以介绍营业时间、地址和菜单。请问您想做什么？',
    silence: '您还在吗？我可以帮您订位、改期、取消预订，也可以介绍本店情况。',
    goodbye: '感谢致电金饺子馆，祝您愉快！',
    tooLarge: '12 位以上的聚餐，请直接打电话给餐厅安排包间，我们的电话是 +1 (415) 555-0132。',
    cancelledBooking: '没关系，已经取消了。还有其他可以帮您的吗？',
  },
};

function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : `{${k}}`));
}

function formatDateLong(iso, lang) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (lang === 'zh') return `${m}月${d}日`;
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getDay()];
  const month = Object.keys(MONTHS_EN).find((k) => MONTHS_EN[k] === m);
  const monthName = month ? month[0].toUpperCase() + month.slice(1) : m;
  return `${weekday}, ${monthName} ${d}`;
}

function formatTimeSpoken(hhmm, lang) {
  const [h, m] = hhmm.split(':').map(Number);
  if (lang === 'zh') {
    const period = h < 11 ? '上午' : h < 13 ? '中午' : h < 18 ? '下午' : '晚上';
    const hh = h > 12 ? h - 12 : h;
    return `${period}${hh}点${m === 30 ? '半' : ''}`;
  }
  const period = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}${m === 30 ? ':30' : ''} ${period}`;
}

function hasCjk(text) {
  return /[\u4e00-\u9fff]/.test(text);
}

class LocalBrain {
  constructor({ store, sms }) {
    this.store = store;
    this.sms = sms || null;
    this.language = 'en';
    this.reset();
  }

  reset() {
    this.mode = 'idle'; // idle | booking | modifying | cancelling | waitlisting
    this.pending = {}; // { partySize, date, time, name, phone }
    this.awaiting = null; // what we asked last: party|date|time|name|phone|confirm|choice|lookup|which|change
    this.confirm = null; // { kind, ... } awaiting a yes/no
    this.choices = null; // offered slots [{date,time,tables}]
    this.found = null; // reservations found by phone lookup
    this.target = null; // reservation being modified/cancelled
    this.silenceCount = 0;
    this.outcome = null;
  }

  t(key, vars) {
    return fill(R[this.language][key], vars || {});
  }

  detectLanguage(text, langHint) {
    if (langHint && /^zh/i.test(langHint)) return 'zh';
    if (hasCjk(text)) return 'zh';
    if (langHint && /^en/i.test(langHint)) return 'en';
    return this.language;
  }

  // ---------- entity extraction ----------

  extractPartySize(text) {
    const lower = text.toLowerCase();
    // "five or six", "5 or 6", "五六个人" -> range, needs clarification
    const rangeEn = lower.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\s+or\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\b/);
    if (rangeEn) {
      const toNum = (w) => (EN_DIGIT_WORDS[w] !== undefined ? EN_DIGIT_WORDS[w] : parseInt(w, 10));
      return { range: [toNum(rangeEn[1]), toNum(rangeEn[2])] };
    }
    const cnRange = text.match(/([一二两三四五六七八九十])\s*或\s*([一二两三四五六七八九十])/);
    if (cnRange) return { range: [CN_NUMERALS[cnRange[1]], CN_NUMERALS[cnRange[2]]] };
    // "table for four", "party of 5", "4 people", "4 of us", "四个人", "四位"
    const m =
      lower.match(/(?:table|party|reservation|booking)\s+(?:for|of)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/) ||
      lower.match(/\b(\d{1,2})\s*(?:people|persons|guests|adults|kids|children)\b/) ||
      lower.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:people|persons|guests)\b/) ||
      lower.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+of\s+us\b/) ||
      // No \b after 位/人: \b is an ASCII word boundary and never matches
      // after a CJK character, so "四位" at end of string would fail.
      text.match(/([一二两三四五六七八九十]{1,2})\s*(?:个人|位|人)/) ||
      text.match(/(\d{1,2})\s*(?:个人|位|人)/);
    if (m) {
      const w = m[1];
      const n = EN_DIGIT_WORDS[w] !== undefined ? EN_DIGIT_WORDS[w] : parseCnNum(w) ?? parseInt(w, 10);
      return { size: n };
    }
    // Bare number as the answer to "how many people?"
    if (this.awaiting === 'party') {
      const bare = lower.match(/^\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s*$/) ||
        text.match(/^\s*([一二两三四五六七八九十]{1,2})\s*$/);
      if (bare) {
        const w = bare[1];
        const n = EN_DIGIT_WORDS[w] !== undefined ? EN_DIGIT_WORDS[w] : parseCnNum(w) ?? parseInt(w, 10);
        return { size: n };
      }
    }
    return null;
  }

  extractDate(text) {
    const lower = text.toLowerCase();
    const ref = this.store.referenceDate;
    const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const add = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return fmt(d); };
    if (/\btoday\b/.test(lower) || /今天|今晚/.test(text)) return add(0);
    if (/\btomorrow\b/.test(lower) || /明天|明晚/.test(text)) return add(1);
    if (/后天/.test(text)) return add(2);
    if (/大后天/.test(text)) return add(3);
    // "next Friday" = the Friday of next week
    const nextWd = lower.match(/\bnext\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (nextWd) {
      const target = WEEKDAYS_EN.indexOf(nextWd[1]);
      let delta = (target - today.getDay() + 7) % 7;
      delta = delta === 0 ? 7 : delta;
      return add(delta + 7);
    }
    const thisWd = lower.match(/\b(?:this\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (thisWd) {
      const target = WEEKDAYS_EN.indexOf(thisWd[1]);
      const delta = (target - today.getDay() + 7) % 7;
      return add(delta);
    }
    const zhWd = text.match(/(?:星期|周)([一二三四五六日天])/);
    if (zhWd) {
      const target = WEEKDAYS_ZH[zhWd[1]];
      const delta = (target - today.getDay() + 7) % 7;
      return add(delta);
    }
    // "December 20", "Dec 20", "20th of December"
    const mEn = lower.match(/\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/);
    if (mEn) {
      const month = MONTHS_EN[mEn[1].slice(0, 3)] || MONTHS_EN[mEn[1]];
      const monthNum = MONTHS_EN[mEn[1]] || month;
      const day = parseInt(mEn[2], 10);
      let year = today.getFullYear();
      let candidate = new Date(year, monthNum - 1, day);
      if (candidate < today) candidate = new Date(year + 1, monthNum - 1, day);
      return fmt(candidate);
    }
    const mZh = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
    if (mZh) {
      let year = today.getFullYear();
      let candidate = new Date(year, parseInt(mZh[1], 10) - 1, parseInt(mZh[2], 10));
      if (candidate < today) candidate = new Date(year + 1, parseInt(mZh[1], 10) - 1, parseInt(mZh[2], 10));
      return fmt(candidate);
    }
    const mSlash = lower.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
    if (mSlash) {
      const year = mSlash[3] ? parseInt(mSlash[3], 10) : today.getFullYear();
      let candidate = new Date(year, parseInt(mSlash[1], 10) - 1, parseInt(mSlash[2], 10));
      if (!mSlash[3] && candidate < today) candidate = new Date(year + 1, parseInt(mSlash[1], 10) - 1, parseInt(mSlash[2], 10));
      return fmt(candidate);
    }
    return null;
  }

  extractTime(text) {
    const lower = text.toLowerCase();
    if (/\bnoon\b|\bmidday\b/.test(lower)) return '12:00';
    // "half past seven" / "7:30 pm" / "19:00" / "晚上七点半" / "7点"
    const half = lower.match(/\bhalf past\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/);
    if (half) {
      const h = EN_DIGIT_WORDS[half[1]];
      return this.normalizeHour(h, 'pm') + ':30';
    }
    const m24 = lower.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (m24) {
      let h = parseInt(m24[1], 10);
      const min = m24[2];
      if (/\b ?pm\b/.test(lower) && h < 12) return `${String(h + 12).padStart(2, '0')}:${min}`;
      if (/\b ?am\b/.test(lower) && h === 12) return `00:${min}`;
      // Bare "7:30" at a restaurant means 7:30 PM, not AM.
      if (!/\b ?[ap]m\b/.test(lower) && h >= 1 && h <= 10) h += 12;
      return `${String(h).padStart(2, '0')}:${min}`;
    }
    // "at 7", "at 7:30" — the bare hour after "at" is a time.
    const mAt = lower.match(/\bat\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\b/);
    if (mAt) {
      let h = parseInt(mAt[1], 10);
      const min = mAt[2] || '00';
      if (mAt[3] === 'pm' && h < 12) h += 12;
      else if (mAt[3] === 'am' && h === 12) h = 0;
      else if (!mAt[3] && h >= 1 && h <= 10) h += 12;
      return `${String(h).padStart(2, '0')}:${min}`;
    }
    const mAmpm = lower.match(/\b(\d{1,2})\s*(?::([0-5]\d))?\s*(am|pm)\b/);
    if (mAmpm) {
      let h = parseInt(mAmpm[1], 10);
      const min = mAmpm[2] || '00';
      if (mAmpm[3] === 'pm' && h < 12) h += 12;
      if (mAmpm[3] === 'am' && h === 12) h = 0;
      return `${String(h).padStart(2, '0')}:${min}`;
    }
    const mZh = text.match(/(上午|早上|中午|下午|晚上|夜里)?\s*([一二两三四五六七八九十]{1,2}|\d{1,2})\s*点\s*(半|([0-5]\d)\s*分)?/);
    if (mZh) {
      const period = mZh[1] || '';
      let h = parseCnNum(mZh[2]) ?? parseInt(mZh[2], 10);
      const min = mZh[3] === '半' ? '30' : mZh[4] || '00';
      if (/下午|晚上|夜里/.test(period)) {
        if (h < 12) h += 12;
      } else if (/中午/.test(period)) {
        if (h < 12) h += 12;
      } else if (!period) {
        // Bare "7点" at a restaurant in the evening context: assume PM.
        if (h >= 1 && h <= 10) h += 12;
      }
      return `${String(h).padStart(2, '0')}:${min}`;
    }
    // Bare hour as the answer to "what time?"
    if (this.awaiting === 'time') {
      const bare = lower.match(/^\s*(\d{1,2})\s*$/) || text.match(/^\s*([一二两三四五六七八九十]{1,2})\s*$/);
      if (bare) {
        const w = bare[1];
        let h = EN_DIGIT_WORDS[w] !== undefined ? EN_DIGIT_WORDS[w] : parseCnNum(w) ?? parseInt(w, 10);
        if (h >= 1 && h <= 10) h += 12;
        return `${String(h).padStart(2, '0')}:00`;
      }
    }
    return null;
  }

  normalizeHour(h, ampm) {
    if (ampm === 'pm' && h < 12) return String(h + 12).padStart(2, '0');
    return String(h).padStart(2, '0');
  }

  extractPhone(text) {
    // Spoken digit words: "four one five five five five ..."
    const words = text.toLowerCase().match(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g);
    if (words && words.length >= 7) {
      return words.map((w) => EN_DIGIT_WORDS[w]).join('');
    }
    const digits = text.replace(/\D/g, '');
    if (digits.length >= 7) {
      // Keep the last 10-11 digits (drops country-code prefixes cleanly).
      return digits.slice(-11);
    }
    return null;
  }

  extractName(text) {
    const m =
      text.match(/my name is\s+([A-Za-z][A-Za-z' -]{1,30})/i) ||
      text.match(/\bname(?:'s| is)?\s+([A-Za-z][A-Za-z' -]{1,30})/i) ||
      text.match(/this is\s+([A-Za-z][A-Za-z' -]{1,30})/i) ||
      text.match(/i'?m\s+([A-Za-z][A-Za-z' -]{1,30})/i) ||
      text.match(/我叫\s*([\u4e00-\u9fff]{2,4})/) ||
      text.match(/我是\s*([\u4e00-\u9fff]{2,4})/);
    if (m) return m[1].trim();
    if (this.awaiting === 'name') {
      // "Ben" — or "Ben, 415 555 0132" (name + phone in one breath).
      const firstPart = text.split(',')[0].trim();
      const bare = text.trim();
      const candidate = /^[A-Za-z][A-Za-z' -]{1,30}$/.test(firstPart)
        ? firstPart
        : /^[\u4e00-\u9fff]{2,4}$/.test(bare)
          ? bare
          : null;
      if (candidate && !/\b(book|cancel|change|table|people|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  // ---------- intent detection ----------

  isYes(text) {
    const lower = text.toLowerCase().trim();
    return /^(yes|yeah|yep|sure|ok|okay|correct|right|that'?s right|please do|go ahead|book it|confirm|好的|可以|对|没错|确认|行|嗯|是的)\b/.test(lower) ||
      /\b(yes|yeah|sure)\b/.test(lower) || /^(好的|可以|对|确认|行)$/.test(lower.trim());
  }

  isNo(text) {
    const lower = text.toLowerCase().trim();
    return /^(no|nope|not|don'?t|不对|不要|不是|不行|不用)\b/.test(lower) ||
      /\b(no thanks|no thank you)\b/.test(lower);
  }

  intent(text) {
    const lower = text.toLowerCase();
    if (/\b(cancel|call off)\b/.test(lower) || /取消/.test(text)) return 'cancel';
    if (/\b(change|modify|move|reschedule|switch)\b/.test(lower) || /改|换个时间|调/.test(text)) return 'modify';
    if (/wait ?list|waiting list/.test(lower) || /等候|排队/.test(text)) return 'waitlist';
    if (/\b(hours|open|close|closing)\b/.test(lower) || /营业|几点开门|几点关门|开到几点/.test(text)) return 'hours';
    if (/\b(address|where are you|location|directions)\b/.test(lower) || /地址|在哪|在哪里|怎么走/.test(text)) return 'address';
    if (/\bvegetarian\b/.test(lower) || /素食|素菜/.test(text)) return 'vegetarian';
    if (/\bmenu\b/.test(lower) || /菜单|菜谱|有什么菜/.test(text)) return 'menu';
    if (/\b(book|reserve|reservation|table|seat)\b/.test(lower) || /订|预约/.test(text)) return 'book';
    if (/\b(bye|goodbye|that'?s all|nothing else|no thanks)\b/.test(lower) || /再见|没事了|就这样/.test(text)) return 'goodbye';
    // A bare greeting ("hello", "你好") and nothing else.
    if (/^(hi|hello|hey|good morning|good afternoon|good evening|你好|您好|喂)[!.,\s]*$/i.test(text.trim())) return 'greeting';
    return null;
  }

  // ---------- main entry ----------

  async process(rawText, langHint) {
    const text = (rawText || '').trim();
    const prevLanguage = this.language;
    this.language = this.detectLanguage(text, langHint);
    const languageChanged = this.language !== prevLanguage;

    if (!text) {
      this.silenceCount += 1;
      return { reply: this.t('silence'), language: this.language, languageChanged };
    }
    this.silenceCount = 0;

    // A yes/no answer always wins while we are waiting for confirmation.
    if (this.confirm) {
      if (this.isYes(text)) return { ...(await this.applyConfirm(true)), language: this.language, languageChanged };
      if (this.isNo(text)) return { ...(await this.applyConfirm(false)), language: this.language, languageChanged };
    }

    const what = this.intent(text);

    // Changing your mind mid-call beats continuing the current flow.
    if (what === 'cancel' && this.mode !== 'cancelling') {
      this.confirm = null;
      this.startLookup('cancelling');
      return { reply: this.t('askPhoneForLookup'), language: this.language, languageChanged };
    }
    if (what === 'modify' && this.mode !== 'modifying') {
      this.confirm = null;
      this.startLookup('modifying');
      return { reply: this.t('askPhoneForLookup'), language: this.language, languageChanged };
    }
    if (what === 'goodbye') {
      return { reply: this.t('goodbye'), language: this.language, languageChanged, endCall: true };
    }

    // Info questions can be answered any time, without losing the flow.
    if (what === 'hours') return { reply: this.t('hours'), language: this.language, languageChanged };
    if (what === 'address') return { reply: this.t('address'), language: this.language, languageChanged };
    if (what === 'menu') return { reply: this.t('menu'), language: this.language, languageChanged };
    if (what === 'vegetarian') return { reply: this.t('vegetarian'), language: this.language, languageChanged };
    if (what === 'greeting') return { reply: this.t('greeting'), language: this.language, languageChanged };

    switch (this.mode) {
      case 'booking':
        return { ...(await this.continueBooking(text)), language: this.language, languageChanged };
      case 'modifying':
      case 'cancelling':
        return { ...(await this.continueLookup(text)), language: this.language, languageChanged };
      case 'waitlisting':
        return { ...(await this.continueWaitlist(text)), language: this.language, languageChanged };
      default:
        break;
    }

    if (what === 'waitlist') {
      this.confirm = null;
      this.mode = 'waitlisting';
      this.pending = {};
      this.awaiting = null;
      return { ...(await this.continueWaitlist(text)), language: this.language, languageChanged };
    }
    if (what === 'book' || this.extractPartySize(text) || this.extractDate(text)) {
      this.confirm = null;
      this.mode = 'booking';
      this.pending = {};
      this.awaiting = null;
      return { ...(await this.continueBooking(text)), language: this.language, languageChanged };
    }

    return { reply: this.t('fallback'), language: this.language, languageChanged };
  }

  // ---------- booking flow ----------

  async continueBooking(text) {
    // The caller was offered alternative slots: pick one, suggest another
    // time, decline them, or join the waitlist instead.
    if (this.awaiting === 'choice' && this.choices) {
      const picked = this.tryPickChoice(text);
      if (picked) {
        this.pending.date = picked.date;
        this.pending.time = picked.time;
        this.choices = null;
        this.awaiting = null;
      } else {
        // A new time ("how about 8pm?") beats a bare "no" — check it first.
        const newDate = this.extractDate(text);
        const newTime = this.extractTime(text);
        if (newDate || newTime) {
          if (newDate) this.pending.date = newDate;
          if (newTime) this.pending.time = newTime;
          this.choices = null;
          this.awaiting = null;
        } else if (this.intent(text) === 'waitlist' || this.isNo(text)) {
          this.choices = null;
          this.mode = 'waitlisting';
          this.awaiting = null;
          return this.continueWaitlist(text);
        } else {
          return {
            reply: this.t('askSlotChoice', {
              slots: this.choices
                .map((s) => `${formatDateLong(s.date, this.language)} ${formatTimeSpoken(s.time, this.language)}`)
                .join(this.language === 'zh' ? '、' : ', '),
              time: formatTimeSpoken(this.pending.time, this.language),
            }),
          };
        }
      }
    }

    const size = this.extractPartySize(text);
    if (size) {
      if (size.range) {
        // Note: no early return — the same utterance may also carry the
        // date and time, and we want to keep those.
        this.pending.partyRange = size.range;
        this.awaiting = 'partyClarify';
      } else {
        if (size.size > tools.MAX_PARTY_SIZE) {
          this.mode = 'idle';
          this.pending = {};
          return { reply: this.t('tooLarge') };
        }
        this.pending.partySize = size.size;
      }
    }
    // Resolve a pending "five or six?" clarification — but only when the
    // caller is actually answering it (not when they gave a fresh range).
    if (this.awaiting === 'partyClarify' && this.pending.partyRange && !size?.range) {
      const [a, b] = this.pending.partyRange;
      // A bare number ("five"), "the first one", or "the second one".
      const bare = text.trim().toLowerCase();
      let nVal = null;
      if (/^\d{1,2}$/.test(bare)) nVal = parseInt(bare, 10);
      else if (EN_DIGIT_WORDS[bare] !== undefined) nVal = EN_DIGIT_WORDS[bare];
      else if (/^[一二两三四五六七八九十]{1,2}$/.test(text.trim())) nVal = parseCnNum(text.trim());
      if (nVal !== null && (nVal === a || nVal === b)) {
        this.pending.partySize = nVal;
        delete this.pending.partyRange;
        this.awaiting = null;
      } else if (/\bfirst\b|第一个/.test(text.toLowerCase())) {
        this.pending.partySize = a;
        delete this.pending.partyRange;
        this.awaiting = null;
      } else if (/\bsecond\b|第二个/.test(text.toLowerCase())) {
        this.pending.partySize = b;
        delete this.pending.partyRange;
        this.awaiting = null;
      }
      // Otherwise the range stays pending; the missing-party check below
      // asks the clarification question again.
    }
    const date = this.extractDate(text);
    if (date) this.pending.date = date;
    const time = this.extractTime(text);
    if (time) this.pending.time = time;

    if (!this.pending.partySize) {
      if (this.pending.partyRange) {
        const [a, b] = this.pending.partyRange;
        this.awaiting = 'partyClarify';
        return { reply: this.t('askPartyClarify', { a, b }) };
      }
      // "a few of us" / "some friends" with no number at all.
      if (/\b(a few|some|several|a couple|我们几个|几个人|几位朋友)\b/i.test(text)) {
        this.awaiting = 'party';
        return { reply: this.t('askPartyRough') };
      }
      this.awaiting = 'party';
      return { reply: this.t('askParty') };
    }
    if (!this.pending.date) {
      this.awaiting = 'date';
      return { reply: this.t('askDate') };
    }
    if (!this.pending.time) {
      this.awaiting = 'time';
      return { reply: this.t('askTime') };
    }
    // Check the table before asking for name and phone — no point
    // collecting contact details for a slot that does not exist.
    if (!this.pending.name) {
      const early = tools.checkAvailability(this.store, {
        partySize: this.pending.partySize,
        date: this.pending.date,
        time: this.pending.time,
      });
      if (!early.available) {
        if (early.error === 'date_in_past') {
          delete this.pending.date;
          this.awaiting = 'date';
          return { reply: this.t('askDate') };
        }
        if (early.error === 'time_invalid') {
          delete this.pending.time;
          this.awaiting = 'time';
          return { reply: this.t('askTime') };
        }
        const nearest = tools.findNearestSlots(this.store, {
          partySize: this.pending.partySize,
          date: this.pending.date,
          preferredTime: this.pending.time,
        });
        this.choices = nearest;
        this.awaiting = 'choice';
        const slotText = nearest
          .map((s) => `${formatDateLong(s.date, this.language)} ${formatTimeSpoken(s.time, this.language)}`)
          .join(this.language === 'zh' ? '、' : ', ');
        return {
          reply: this.t('noTable', {
            time: formatTimeSpoken(this.pending.time, this.language),
            date: formatDateLong(this.pending.date, this.language),
            slots: slotText,
          }),
        };
      }
    }
    if (!this.pending.name) {
      const name = this.extractName(text);
      if (name) {
        this.pending.name = name;
      } else {
        this.awaiting = 'name';
        return {
          reply: this.t('askName', {
            n: this.pending.partySize,
            date: formatDateLong(this.pending.date, this.language),
            time: formatTimeSpoken(this.pending.time, this.language),
          }),
        };
      }
    }
    if (!this.pending.phone) {
      const phone = this.extractPhone(text);
      if (phone) {
        this.pending.phone = phone;
      } else {
        this.awaiting = 'phone';
        return { reply: this.t('askPhone', { name: this.pending.name }) };
      }
    }

    // Everything collected: check the table, then ask to confirm.
    const check = tools.checkAvailability(this.store, {
      partySize: this.pending.partySize,
      date: this.pending.date,
      time: this.pending.time,
    });
    if (!check.available) {
      if (check.error === 'party_too_large') {
        this.mode = 'idle';
        this.pending = {};
        return { reply: this.t('tooLarge') };
      }
      if (check.error === 'date_in_past') {
        delete this.pending.date;
        this.awaiting = 'date';
        return { reply: this.t('askDate') };
      }
      if (check.error === 'time_invalid') {
        delete this.pending.time;
        this.awaiting = 'time';
        return { reply: this.t('askTime') };
      }
      const nearest = tools.findNearestSlots(this.store, {
        partySize: this.pending.partySize,
        date: this.pending.date,
        preferredTime: this.pending.time,
      });
      this.choices = nearest;
      this.awaiting = 'choice';
      const slotText = nearest
        .map((s) => `${formatDateLong(s.date, this.language)} ${formatTimeSpoken(s.time, this.language)}`)
        .join(this.language === 'zh' ? '、' : ', ');
      return {
        reply: this.t('noTable', {
          time: formatTimeSpoken(this.pending.time, this.language),
          date: formatDateLong(this.pending.date, this.language),
          slots: slotText,
        }),
      };
    }
    this.confirm = { kind: 'book', tables: check.tables };
    this.awaiting = 'confirm';
    return {
      reply: this.t('confirmBook', {
        n: this.pending.partySize,
        date: formatDateLong(this.pending.date, this.language),
        time: formatTimeSpoken(this.pending.time, this.language),
        name: this.pending.name,
      }),
    };
  }

  /** The caller picked one of the offered alternative slots. */
  tryPickChoice(text) {
    if (!this.choices || !this.choices.length) return null;
    const time = this.extractTime(text);
    const date = this.extractDate(text);
    for (let i = 0; i < this.choices.length; i++) {
      const c = this.choices[i];
      const ordinal = this.language === 'zh'
        ? ['第一个', '第二个', '第三个'][i]
        : ['first', 'second', 'third'][i];
      // A bare date ("how about Sunday?") means "same time, another day" —
      // it must NOT pick that day's first slot. Only a time, or a time
      // with a date, or an explicit ordinal picks a slot.
      if (
        (time && c.time === time && (!date || c.date === date)) ||
        (ordinal && text.toLowerCase().includes(ordinal))
      ) {
        return c;
      }
    }
    return null;
  }

  async applyConfirm(yes) {
    const confirm = this.confirm;
    this.confirm = null;
    if (!yes) {
      if (confirm.kind === 'book') {
        this.mode = 'idle';
        this.pending = {};
        return { reply: this.t('cancelledBooking') };
      }
      if (confirm.kind === 'modify' || confirm.kind === 'cancel') {
        this.mode = 'idle';
        this.target = null;
        return { reply: this.t('cancelledBooking') };
      }
      return { reply: this.t('fallback') };
    }
    if (confirm.kind === 'book') {
      const result = tools.createReservation(this.store, {
        name: this.pending.name,
        phone: this.pending.phone,
        partySize: this.pending.partySize,
        date: this.pending.date,
        time: this.pending.time,
      });
      if (!result.ok) {
        this.mode = 'idle';
        this.pending = {};
        return { reply: this.t('fallback') };
      }
      const booking = result.booking;
      this.outcome = `booked ${booking.id}`;
      this.mode = 'idle';
      this.pending = {};
      if (this.sms) {
        await this.sms.send({ to: booking.phone, body: this.sms.confirmationText(booking) });
      }
      return {
        reply: this.t('booked', {
          id: booking.id,
          n: booking.partySize,
          date: formatDateLong(booking.date, this.language),
          time: formatTimeSpoken(booking.time, this.language),
          phone: booking.phone,
        }),
      };
    }
    if (confirm.kind === 'modify') {
      const result = tools.modifyReservation(this.store, this.target.id, confirm.changes);
      this.target = null;
      this.mode = 'idle';
      if (!result.ok) return { reply: this.t('fallback') };
      this.outcome = `modified ${result.booking.id}`;
      return {
        reply: this.t('modified', {
          id: result.booking.id,
          n: result.booking.partySize,
          date: formatDateLong(result.booking.date, this.language),
          time: formatTimeSpoken(result.booking.time, this.language),
        }),
      };
    }
    if (confirm.kind === 'cancel') {
      const result = tools.cancelReservation(this.store, this.target.id);
      const freed = result.booking;
      this.target = null;
      this.mode = 'idle';
      if (!result.ok) return { reply: this.t('fallback') };
      this.outcome = `cancelled ${freed.id}`;
      // A freed table may unblock someone on the waitlist — tell them.
      if (this.sms) {
        const next = tools.firstMatchingWaitlistEntry(this.store, freed);
        if (next) {
          this.store.resolveWaitlist(next.id, 'notified');
          await this.sms.send({ to: next.phone, body: this.sms.waitlistOpenedText(next, freed) });
        }
      }
      return {
        reply: this.t('cancelled', {
          id: freed.id,
          date: formatDateLong(freed.date, this.language),
          time: formatTimeSpoken(freed.time, this.language),
        }),
      };
    }
    return { reply: this.t('fallback') };
  }

  // ---------- modify / cancel lookup ----------

  startLookup(mode) {
    this.mode = mode;
    this.awaiting = 'lookup';
    this.pending = {};
    this.found = null;
    this.target = null;
  }

  async continueLookup(text) {
    // Choosing among several reservations found under one number.
    if (this.awaiting === 'which' && this.found) {
      const picked = this.pickFromFound(text);
      if (picked) {
        this.target = picked;
        this.awaiting = null;
        return this.afterTargetPicked();
      }
      return {
        reply: this.t('askWhichBooking', {
          count: this.found.length,
          list: this.describeFound(),
        }),
      };
    }
    // We already have a target and are collecting what to change.
    if (this.mode === 'modifying' && this.target) {
      return this.continueModify(text);
    }
    const phone = this.extractPhone(text);
    if (!phone) {
      return { reply: this.t('askPhoneForLookup') };
    }
    const found = this.store.findByPhone(phone);
    if (!found.length) {
      this.mode = 'idle';
      return { reply: this.t('notFound') };
    }
    this.found = found;
    if (found.length === 1) {
      this.target = found[0];
      return this.afterTargetPicked();
    }
    this.awaiting = 'which';
    return {
      reply: this.t('askWhichBooking', { count: found.length, list: this.describeFound() }),
    };
  }

  describeFound() {
    return this.found
      .map((b, i) => {
        const label = this.language === 'zh' ? `第${i + 1}个` : ['first', 'second', 'third'][i] || `#${i + 1}`;
        return `${label}: ${formatDateLong(b.date, this.language)} ${formatTimeSpoken(b.time, this.language)}, ${b.partySize} ${this.language === 'zh' ? '位' : 'people'}`;
      })
      .join(this.language === 'zh' ? '；' : '; ');
  }

  pickFromFound(text) {
    const lower = text.toLowerCase();
    const ordinals = this.language === 'zh'
      ? ['第一个', '第二个', '第三个']
      : ['first', 'second', 'third'];
    for (let i = 0; i < this.found.length; i++) {
      if (ordinals[i] && lower.includes(ordinals[i])) return this.found[i];
      if (text.includes(this.found[i].id)) return this.found[i];
    }
    const date = this.extractDate(text);
    const time = this.extractTime(text);
    for (const b of this.found) {
      if (date && b.date === date && (!time || b.time === time)) return b;
      if (time && b.time === time && !date) return b;
    }
    return null;
  }

  afterTargetPicked() {
    const b = this.target;
    if (this.mode === 'cancelling') {
      this.confirm = { kind: 'cancel' };
      this.awaiting = 'confirm';
      return {
        reply: this.t('confirmCancel', {
          n: b.partySize,
          date: formatDateLong(b.date, this.language),
          time: formatTimeSpoken(b.time, this.language),
        }),
      };
    }
    this.awaiting = 'change';
    return { reply: this.t('askWhatChange') };
  }

  async continueModify(text) {
    const old = {
      partySize: this.target.partySize,
      date: this.target.date,
      time: this.target.time,
    };
    const date = this.extractDate(text);
    const time = this.extractTime(text);
    const size = this.extractPartySize(text);
    const changes = {};
    if (date) changes.date = date;
    if (time) changes.time = time;
    if (size && size.size) changes.partySize = size.size;
    if (!Object.keys(changes).length) {
      return { reply: this.t('askWhatChange') };
    }
    const next = { ...old, ...changes };
    // Check first, apply only after the caller says yes.
    const check = tools.checkAvailabilityExcluding(this.store, next, this.target.id);
    if (!check.available) {
      if (check.error) return { reply: this.t('fallback') };
      const nearest = tools.findNearestSlots(this.store, {
        partySize: next.partySize,
        date: next.date,
        preferredTime: next.time,
      });
      const slotText = nearest
        .map((s) => `${formatDateLong(s.date, this.language)} ${formatTimeSpoken(s.time, this.language)}`)
        .join(this.language === 'zh' ? '、' : ', ');
      return {
        reply: this.t('noTable', {
          time: formatTimeSpoken(next.time, this.language),
          date: formatDateLong(next.date, this.language),
          slots: slotText,
        }),
      };
    }
    this.confirm = { kind: 'modify', changes };
    this.awaiting = 'confirm';
    return {
      reply: this.t('confirmModify', {
        n: next.partySize,
        date: formatDateLong(next.date, this.language),
        time: formatTimeSpoken(next.time, this.language),
      }),
    };
  }

  // ---------- waitlist ----------

  async continueWaitlist(text) {
    const size = this.extractPartySize(text);
    if (size && size.size) this.pending.partySize = size.size;
    const date = this.extractDate(text);
    if (date) this.pending.date = date;
    const time = this.extractTime(text);
    if (time) this.pending.time = time;
    if (!this.pending.partySize) { this.awaiting = 'party'; return { reply: this.t('askParty') }; }
    if (!this.pending.date) { this.awaiting = 'date'; return { reply: this.t('askDate') }; }
    if (!this.pending.time) { this.awaiting = 'time'; return { reply: this.t('askTime') }; }
    if (!this.pending.name) {
      const name = this.extractName(text);
      if (name) this.pending.name = name;
      else { this.awaiting = 'name'; return { reply: this.t('askName', { n: this.pending.partySize, date: formatDateLong(this.pending.date, this.language), time: formatTimeSpoken(this.pending.time, this.language) }) }; }
    }
    if (!this.pending.phone) {
      const phone = this.extractPhone(text);
      if (phone) this.pending.phone = phone;
      else { this.awaiting = 'phone'; return { reply: this.t('askPhone', { name: this.pending.name }) }; }
    }
    const result = tools.joinWaitlist(this.store, { ...this.pending });
    if (!result.ok) return { reply: this.t('fallback') };
    this.outcome = `waitlisted ${result.entry.id}`;
    this.mode = 'idle';
    this.pending = {};
    if (this.sms) {
      await this.sms.send({ to: result.entry.phone, body: this.sms.waitlistText(result.entry) });
    }
    return {
      reply: this.t('waitlistConfirm', {
        n: result.entry.partySize,
        date: formatDateLong(result.entry.date, this.language),
        time: formatTimeSpoken(result.entry.time, this.language),
      }),
    };
  }
}

module.exports = { LocalBrain, formatDateLong, formatTimeSpoken };
