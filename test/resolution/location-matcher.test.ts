import { describe, it, expect } from 'vitest';
import { matchOracleLocation } from '../../src/resolution/location-matcher.mjs';

describe('Oracle Location Matcher', () => {
  const mockLocationMetadata = {
    cities: [
      'Falls Church, Falls Church City, VA',
      'Richmond, Richmond City, VA',
      'McKinney, Collin, TX',
      'Aaronsburg, Centre, PA'
    ],
    states: ['VA', 'TX', 'PA', 'CA', 'NY'],
    counties: ['Falls Church City, VA', 'Collin, TX', 'Centre, PA'],
    stateMap: {
      Virginia: 'VA',
      Texas: 'TX',
      Pennsylvania: 'PA',
      California: 'CA',
      'New York': 'NY'
    },
    countries: ['United States', 'Canada', 'United Kingdom'],
    postalCodes: [
      '22046, Falls Church, Falls Church City, VA',
      '75069, McKinney, Collin, TX',
      '16820, Aaronsburg, Centre, PA'
    ],
    phoneCountryCodes: [
      '+1 (American Samoa)',
      '+1 (Canada)',
      '+1 (United States)',
      '+91 (India)'
    ]
  };

  it('matches city into exact Oracle autocomplete string format', () => {
    const matched = matchOracleLocation({
      addressLine1: '123 Main St',
      city: 'Falls Church',
      state: 'VA',
      postalCode: '22046'
    }, mockLocationMetadata);

    expect(matched.city).toBe('Falls Church, Falls Church City, VA');
    expect(matched.rawCity).toBe('Falls Church');
    expect(matched.county).toBe('Falls Church City');
    expect(matched.state).toBe('VA');
    expect(matched.stateFullName).toBe('Virginia');
  });

  it('resolves full state name from abbreviation', () => {
    const matched = matchOracleLocation({
      addressLine1: '456 Oak Rd',
      city: 'McKinney',
      state: 'TX',
      postalCode: '75069'
    }, mockLocationMetadata);

    expect(matched.state).toBe('TX');
    expect(matched.stateFullName).toBe('Texas');
    expect(matched.city).toBe('McKinney, Collin, TX');
  });

  it('matches postal code to Oracle autocomplete format if present', () => {
    const matched = matchOracleLocation({
      addressLine1: '123 Main St',
      city: 'Falls Church',
      state: 'VA',
      postalCode: '22046-1234'
    }, mockLocationMetadata);

    expect(matched.postalCode).toBe('22046, Falls Church, Falls Church City, VA');
    expect(matched.rawPostalCode).toBe('22046-1234');
  });

  it('gracefully falls back when metadata lookup misses', () => {
    const matched = matchOracleLocation({
      addressLine1: '789 Pine Ave',
      city: 'UnknownTown',
      state: 'FL',
      postalCode: '33101'
    }, mockLocationMetadata);

    expect(matched.city).toBe('UnknownTown, FL');
    expect(matched.state).toBe('FL');
    expect(matched.postalCode).toBe('33101');
    expect(matched.country).toBe('United States');
    expect(matched.phoneCountryCode).toBe('+1 (United States)');
  });

  it('disambiguates shared phone dial codes using candidate country', () => {
    const usMatch = matchOracleLocation({
      addressLine1: '123 Main St',
      city: 'Falls Church',
      state: 'VA',
      postalCode: '22046',
      country: 'United States',
      phoneCountry: '+1'
    }, mockLocationMetadata);
    const caMatch = matchOracleLocation({
      addressLine1: '123 Maple Ave',
      city: 'Toronto',
      state: 'ON',
      postalCode: 'M5V',
      country: 'Canada',
      phoneCountry: '+1'
    }, mockLocationMetadata);
    const inMatch = matchOracleLocation({
      addressLine1: '123 MG Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001',
      country: 'India',
      phoneCountry: '+91'
    }, mockLocationMetadata);

    expect(usMatch.phoneCountryCode).toBe('+1 (United States)');
    expect(caMatch.phoneCountryCode).toBe('+1 (Canada)');
    expect(inMatch.phoneCountryCode).toBe('+91 (India)');
  });
});
