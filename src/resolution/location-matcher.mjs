// Status: DRAFT

/**
 * Matches a phone dial code and country name to the exact Oracle `Country code`
 * dropdown option (e.g. `"+1 (United States)"`).
 * @param {string|undefined} rawCode
 * @param {string|undefined} rawCountry
 * @param {string[]} [phoneCountryCodes]
 * @returns {string}
 */
export function matchPhoneCountryCode(rawCode, rawCountry, phoneCountryCodes = []) {
  const cleanCode = String(rawCode || '+1').trim();
  const fallback = cleanCode || '+1';
  if (!phoneCountryCodes.length) return fallback;
  if (phoneCountryCodes.includes(cleanCode)) return cleanCode;

  const dialPrefix = cleanCode.split(/[\s(]/)[0] || fallback;
  const normalizedPrefix = dialPrefix.startsWith('+') ? dialPrefix : `+${dialPrefix}`;
  const byDial = phoneCountryCodes.filter(opt => opt.startsWith(`${normalizedPrefix} (`));
  if (byDial.length === 1 && byDial[0]) return byDial[0];

  const countryLower = String(rawCountry || 'United States').trim().toLowerCase();
  const pool = byDial.length > 0 ? byDial : phoneCountryCodes;
  const byCountry = pool.find(opt => opt.toLowerCase().includes(`(${countryLower})`));
  if (byCountry) return byCountry;
  if (byDial[0]) return byDial[0];
  return fallback;
}

/**
 * Matches candidate residential address into exact Oracle combobox suggestion strings
 * using reference_metadata.oracle_us_locations (cities, states, counties, postalCodes, phoneCountryCodes).
 *
 * @param {{
 *   addressLine1: string,
 *   addressLine2?: string,
 *   city: string,
 *   county?: string,
 *   state: string,
 *   postalCode: string,
 *   country?: string,
 *   phoneCountry?: string
 * }} address
 * @param {{
 *   cities?: string[],
 *   states?: string[],
 *   counties?: string[],
 *   stateMap?: Record<string,string>,
 *   countries?: string[],
 *   postalCodes?: string[],
 *   phoneCountryCodes?: string[]
 * }} [metadata]
 */
export function matchOracleLocation(address, metadata = {}) {
  const {
    cities = [],
    states = [],
    counties = [],
    stateMap = {},
    countries = [],
    postalCodes = [],
    phoneCountryCodes = []
  } = metadata;

  const rawCity = (address.city || '').trim();
  const rawState = (address.state || '').trim();
  const rawZip = (address.postalCode || '').trim();
  const rawCountry = (address.country || 'United States').trim();

  // 1. Resolve State (2-letter code and full name)
  let stateCode = '';
  let stateFullName = '';

  if (rawState.length === 2 && /^[A-Z]{2}$/i.test(rawState)) {
    stateCode = rawState.toUpperCase();
    // find full name in stateMap (key is full name, value is 2-letter code)
    for (const [fullName, code] of Object.entries(stateMap)) {
      if (code.toUpperCase() === stateCode) {
        stateFullName = fullName;
        break;
      }
    }
  } else if (rawState) {
    // If given full name e.g. "Virginia"
    for (const [fullName, code] of Object.entries(stateMap)) {
      if (fullName.toLowerCase() === rawState.toLowerCase()) {
        stateFullName = fullName;
        stateCode = code.toUpperCase();
        break;
      }
    }
    if (!stateCode && states.includes(rawState)) {
      stateCode = rawState;
    }
  }

  // 2. Resolve City autocomplete string: "City, County, ST"
  let matchedCity = rawCity;
  let matchedCounty = (address.county || '').trim();

  // If candidate has a raw postalCode, check if postalCodes has an exact dropdown match
  if (rawZip && postalCodes.length > 0) {
    const prefix = `${rawZip.slice(0, 5)},`;
    const foundPostal = postalCodes.find(p => p.startsWith(prefix));
    if (foundPostal) {
      // e.g. "00501, Holtsville, Suffolk, NY" -> City: Holtsville, County: Suffolk, ST: NY
      const pParts = foundPostal.split(',').map((/** @type {string} */ s) => s.trim());
      if (!rawCity && pParts[1]) matchedCity = pParts[1];
      if (!matchedCounty && pParts[2]) matchedCounty = pParts[2];
      if (!stateCode && pParts[3]) stateCode = pParts[3];
    }
  }

  if (rawCity && cities.length > 0) {
    const cityPattern = rawCity.toLowerCase();
    // Try matching city name + state code (e.g. "falls church, ... va")
    const candidateMatches = cities.filter(entry => {
      const lower = entry.toLowerCase();
      if (!lower.startsWith(cityPattern)) return false;
      if (stateCode) {
        return lower.endsWith(`, ${stateCode.toLowerCase()}`);
      }
      return true;
    });

    if (candidateMatches.length > 0) {
      // Pick closest matching Oracle autocomplete format
      const best = candidateMatches[0] || rawCity;
      matchedCity = best;
      // Extract county from format: "City, County, ST"
      const parts = best.split(',').map((/** @type {string} */ s) => s.trim());
      if (parts.length >= 3 && !matchedCounty) {
        matchedCounty = parts[1] || '';
      }
    } else {
      // Fallback: format as City, ST if state code known
      matchedCity = stateCode ? `${rawCity}, ${stateCode}` : rawCity;
    }
  }

  // 3. Resolve County
  let finalCounty = matchedCounty;
  let countyOption = finalCounty && stateCode ? `${finalCounty}, ${stateCode}` : finalCounty;
  if (counties.length > 0 && stateCode) {
    const stateMatches = counties.filter(c => c.toLowerCase().endsWith(`, ${stateCode.toLowerCase()}`));
    if (finalCounty) {
      // Look for exact county in list e.g. "Collin, TX"
      const cMatch = stateMatches.find(c => c.toLowerCase().startsWith(finalCounty.toLowerCase()));
      if (cMatch) {
        countyOption = cMatch;
        const cParts = cMatch.split(',')[0];
        if (cParts) finalCounty = cParts.trim();
      }
    } else if (rawCity) {
      const cityCountyMatch = stateMatches.find(c => c.toLowerCase().startsWith(rawCity.toLowerCase()));
      if (cityCountyMatch) {
        countyOption = cityCountyMatch;
        const firstPart = cityCountyMatch.split(',')[0];
        if (firstPart) {
          finalCounty = firstPart.trim();
        }
      }
    }
  }

  // 4. Resolve Postal Code autocomplete string: "00501, City, County, ST" or clean 5-digit
  let matchedPostalCode = rawZip ? rawZip.slice(0, 5) : '';
  if (rawZip && postalCodes.length > 0) {
    const prefix = `${rawZip.slice(0, 5)},`;
    const found = postalCodes.find(p => p.startsWith(prefix));
    if (found) {
      matchedPostalCode = found;
    }
  }

  // 5. Resolve Country
  let matchedCountry = rawCountry;
  if (countries.length > 0) {
    const found = countries.find(c => c.toLowerCase() === rawCountry.toLowerCase());
    if (found) matchedCountry = found;
    else if (countries.includes('United States')) matchedCountry = 'United States';
  }

  // 6. Resolve Phone Country Code option e.g. "+1 (United States)"
  const phoneCountryCode = matchPhoneCountryCode(address.phoneCountry, matchedCountry, phoneCountryCodes);

  return {
    addressLine1: address.addressLine1 || '',
    addressLine2: address.addressLine2 || '',
    city: matchedCity,
    rawCity,
    state: stateCode || rawState,
    stateFullName: stateFullName || rawState,
    county: finalCounty,
    countyOption,
    postalCode: matchedPostalCode,
    rawPostalCode: rawZip,
    country: matchedCountry,
    phoneCountryCode
  };
}
