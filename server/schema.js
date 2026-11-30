const nullableText = { type: ['string', 'null'] };
const textList = { type: 'array', items: { type: 'string' } };

export const reportSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    title: { type: 'string' }, type: { type: 'string', enum: ['near_miss'] },
    what_happened: nullableText, road_users_involved: textList, who_is_at_risk: textList,
    when_dangerous: nullableText, contributing_factors: textList,
    frequency_from_citizen: nullableText,
    severity: { type: ['string', 'null'], enum: ['low', 'medium', 'high', null] },
    suggested_fix: nullableText, quote: nullableText,
    language_spoken: { type: 'string' }, official_text_nl: nullableText,
  },
  required: ['title', 'type', 'what_happened', 'road_users_involved', 'who_is_at_risk',
    'when_dangerous', 'contributing_factors', 'frequency_from_citizen', 'severity',
    'suggested_fix', 'quote', 'language_spoken', 'official_text_nl'],
};

export function cleanText(value, max = 1800) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}
export function cleanList(value) {
  return Array.isArray(value) ? [...new Set(value.map(v => cleanText(v, 160)).filter(Boolean))].slice(0, 20) : [];
}
export const participantRules = [
  ['cyclist', /\b(cyclists?|bicycles?|bikes?|fietser\w*|fiets\w*|bisiklet\w*)\b/i],
  ['pedestrian', /\b(pedestrians?|walking|walkers?|voetganger\w*|liep|lopen|yaya\w*)\b/i],
  ['bus', /\b(bus|buses|bussen|otobüs\w*)\b/i],
  ['car', /\b(cars?|driv(?:e|ing|er)|auto\w*|araba\w*)\b/i],
  ['van', /\b(vans?|bestelbus\w*|busje\w*)\b/i],
  ['truck', /\b(trucks?|lorr(?:y|ies)|vrachtwagen\w*)\b/i],
  ['motorcyclist', /\b(motorcyclists?|motorcycles?|motorrijder\w*|motorfiets\w*)\b/i],
];
export function explicitRoadUsers(transcript) {
  return participantRules.filter(([, regex]) => [...transcript.matchAll(new RegExp(regex.source, 'gi'))].some(match => {
    const before = transcript.slice(Math.max(0, match.index - 35), match.index);
    return !/\b(?:no|without|geen|not a|not any|wasn.t a|weren.t any)\s+(?:\w+\s+){0,2}$/i.test(before);
  })).map(([name]) => name);
}
export function normalizeReport(value = {}, transcript = '', context = {}) {
  const result = {};
  for (const key of reportSchema.required) {
    result[key] = ['road_users_involved', 'who_is_at_risk', 'contributing_factors'].includes(key)
      ? cleanList(value[key]) : cleanText(value[key]);
  }
  result.title = cleanText(value.title, 120) || 'Traffic safety report';
  result.type = 'near_miss';
  result.severity = ['low', 'medium', 'high'].includes(value.severity) ? value.severity : null;
  result.language_spoken = ['en', 'nl', 'tr'].includes(value.language_spoken) ? value.language_spoken : 'en';
  // Simulator facts are immutable. Add explicit transcript participants, never replace the facts.
  const explicit = explicitRoadUsers(transcript);
  result.road_users_involved = [...new Set([...cleanList(context.involved), ...result.road_users_involved.filter(user => explicit.includes(user))])];
  // A quote must be verbatim, including when the model makes an error.
  result.quote = result.quote && transcript.includes(result.quote) ? result.quote : firstSentence(transcript);
  return result;
}
export function firstSentence(transcript) {
  const text = cleanText(transcript, 12000);
  if (!text) return null;
  return (text.match(/[^.!?]+[.!?]?/)?.[0] || text).trim().slice(0, 280);
}
