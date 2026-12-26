const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal'
];

// Multi-char spelling aliases safe for both exact state matching and address text search
const STATE_TEXT_ALIASES = {
  'chhattisgarh': ['chhattisgarh', 'chattisgarh'],
  'delhi': ['delhi', 'new delhi'],
  'jammu and kashmir': ['jammu and kashmir', 'jammu & kashmir'],
  'maharashtra': ['maharashtra', 'maharastra'],
  'odisha': ['odisha', 'orissa'],
  'puducherry': ['puducherry', 'pondicherry'],
  'punjab': ['punjab', 'panjab'],
  'rajasthan': ['rajasthan', 'rajshthan', 'rajsthan'],
  'tamil nadu': ['tamil nadu', 'tamilnadu'],
  'uttar pradesh': ['uttar pradesh', 'uttarpardash', 'uttar pardesh'],
  'uttarakhand': ['uttarakhand', 'uttrakhand', 'uttaranchal', 'uttranchal'],
  'west bengal': ['west bengal', 'westbengal']
};

function escapeRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getStateVariants(stateName) {
  const clean = String(stateName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return [];
  const aliases = STATE_TEXT_ALIASES[clean] || [clean];
  return Array.from(new Set(aliases));
}

/**
 * Builds a MongoDB filter for RojgaarApplication matching any of the given states:
 * 1. `state` field matches (case-insensitive) when `state` is present, OR
 * 2. `state` field is empty/missing AND `address` text contains the state name (or known spelling alias).
 * Returns `{ _id: null }` when `states` is empty so unassigned workers see 0 records.
 */
function buildRojgaarStateFilter(states) {
  const cleanStates = Array.isArray(states)
    ? states.map(s => String(s || '').trim()).filter(Boolean)
    : [];

  if (cleanStates.length === 0) {
    return { _id: null };
  }

  const allVariants = [];
  for (const s of cleanStates) {
    allVariants.push(...getStateVariants(s));
  }

  const uniqueVariants = Array.from(new Set(allVariants));
  const stateExactRegexes = uniqueVariants.map(v => new RegExp(`^\\s*${escapeRegex(v)}\\s*$`, 'i'));
  const addressPattern = uniqueVariants
    .map(v => escapeRegex(v).replace(/\\\s\+/g, '\\s+').replace(/\s+/g, '\\s*'))
    .join('|');
  const addressRegex = new RegExp(`\\b(${addressPattern})\\b`, 'i');

  return {
    $or: [
      { state: { $in: stateExactRegexes } },
      {
        $and: [
          { $or: [{ state: { $in: ['', null] } }, { state: { $exists: false } }] },
          { address: addressRegex }
        ]
      }
    ]
  };
}

module.exports = {
  INDIAN_STATES,
  buildRojgaarStateFilter,
  escapeRegex
};
