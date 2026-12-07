// Status: DRAFT
import { createRequire } from 'node:module';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

/** All 245 Oracle Recruiting Cloud phone country code dropdown options. */
export const ORACLE_PHONE_COUNTRY_CODES = [
  '+93 (Afghanistan)',
  '+358 (Aland Islands)',
  '+355 (Albania)',
  '+213 (Algeria)',
  '+1 (American Samoa)',
  '+376 (Andorra)',
  '+244 (Angola)',
  '+1 (Anguilla)',
  '+672 (Antarctica)',
  '+1 (Antigua and Barbuda)',
  '+54 (Argentina)',
  '+374 (Armenia)',
  '+297 (Aruba)',
  '+61 (Australia)',
  '+43 (Austria)',
  '+994 (Azerbaijan)',
  '+1 (Bahamas)',
  '+973 (Bahrain)',
  '+880 (Bangladesh)',
  '+1 (Barbados)',
  '+375 (Belarus)',
  '+32 (Belgium)',
  '+501 (Belize)',
  '+229 (Benin)',
  '+1 (Bermuda)',
  '+975 (Bhutan)',
  '+591 (Bolivia)',
  '+387 (Bosnia and Herzegovina)',
  '+267 (Botswana)',
  '+47 (Bouvet Island)',
  '+55 (Brazil)',
  '+246 (British Indian Ocean Territory)',
  '+673 (Brunei Darussalam)',
  '+359 (Bulgaria)',
  '+226 (Burkina Faso)',
  '+257 (Burundi)',
  '+238 (Cabo Verde)',
  '+855 (Cambodia)',
  '+237 (Cameroon)',
  '+1 (Canada)',
  '+1 (Cayman Islands)',
  '+236 (Central African Republic)',
  '+235 (Chad)',
  '+56 (Chile)',
  '+86 (China)',
  '+61 (Christmas Island)',
  '+61 (Cocos (Keeling) Islands)',
  '+57 (Colombia)',
  '+269 (Comoros)',
  '+242 (Congo-Brazzaville)',
  '+682 (Cook Islands)',
  '+506 (Costa Rica)',
  "+225 (Cote d'Ivoire)",
  '+385 (Croatia)',
  '+53 (Cuba)',
  '+357 (Cyprus)',
  '+420 (Czech Republic)',
  '+45 (Denmark)',
  '+253 (Djibouti)',
  '+1 (Dominica)',
  '+1 (Dominican Republic)',
  '+243 (DR Congo-Kinshasa)',
  '+593 (Ecuador)',
  '+20 (Egypt)',
  '+503 (El Salvador)',
  '+240 (Equatorial Guinea)',
  '+291 (Eritrea)',
  '+372 (Estonia)',
  '+268 (Eswatini)',
  '+251 (Ethiopia)',
  '+500 (Falkland Islands (Malvinas))',
  '+298 (Faroe Islands)',
  '+679 (Fiji)',
  '+358 (Finland)',
  '+33 (France)',
  '+594 (French Guiana)',
  '+689 (French Polynesia)',
  '+262 (French Southern Territories)',
  '+241 (Gabon)',
  '+220 (Gambia)',
  '+995 (Georgia)',
  '+49 (Germany)',
  '+233 (Ghana)',
  '+350 (Gibraltar)',
  '+30 (Greece)',
  '+299 (Greenland)',
  '+1 (Grenada)',
  '+590 (Guadeloupe)',
  '+1 (Guam)',
  '+502 (Guatemala)',
  '+44 (Guernsey)',
  '+224 (Guinea)',
  '+245 (Guinea-Bissau)',
  '+592 (Guyana)',
  '+509 (Haiti)',
  '+39 (Holy See (Vatican City State))',
  '+504 (Honduras)',
  '+852 (Hong Kong)',
  '+36 (Hungary)',
  '+354 (Iceland)',
  '+91 (India)',
  '+62 (Indonesia)',
  '+98 (Iran, Islamic Republic of)',
  '+964 (Iraq)',
  '+353 (Ireland)',
  '+44 (Isle of Man)',
  '+972 (Israel)',
  '+39 (Italy)',
  '+1 (Jamaica)',
  '+81 (Japan)',
  '+44 (Jersey)',
  '+962 (Jordan)',
  '+7 (Kazakhstan)',
  '+254 (Kenya)',
  '+686 (Kiribati)',
  "+850 (Korea, Democratic People's Republic of)",
  '+82 (Korea, Republic of)',
  '+383 (Kosovo)',
  '+965 (Kuwait)',
  '+996 (Kyrgyzstan)',
  "+856 (Lao People's Democratic Republic)",
  '+371 (Latvia)',
  '+961 (Lebanon)',
  '+266 (Lesotho)',
  '+231 (Liberia)',
  '+218 (Libya)',
  '+423 (Liechtenstein)',
  '+370 (Lithuania)',
  '+352 (Luxembourg)',
  '+853 (Macao)',
  '+261 (Madagascar)',
  '+265 (Malawi)',
  '+60 (Malaysia)',
  '+960 (Maldives)',
  '+223 (Mali)',
  '+356 (Malta)',
  '+692 (Marshall Islands)',
  '+596 (Martinique)',
  '+222 (Mauritania)',
  '+230 (Mauritius)',
  '+262 (Mayotte)',
  '+52 (Mexico)',
  '+691 (Micronesia, Federated States of)',
  '+373 (Moldova)',
  '+377 (Monaco)',
  '+976 (Mongolia)',
  '+382 (Montenegro)',
  '+1 (Montserrat)',
  '+212 (Morocco)',
  '+258 (Mozambique)',
  '+95 (Myanmar)',
  '+264 (Namibia)',
  '+674 (Nauru)',
  '+977 (Nepal)',
  '+31 (Netherlands)',
  '+599 (Netherlands Antilles)',
  '+687 (New Caledonia)',
  '+64 (New Zealand)',
  '+505 (Nicaragua)',
  '+227 (Niger)',
  '+234 (Nigeria)',
  '+683 (Niue)',
  '+672 (Norfolk Island)',
  '+389 (North Macedonia)',
  '+1 (Northern Mariana Islands)',
  '+47 (Norway)',
  '+968 (Oman)',
  '+92 (Pakistan)',
  '+680 (Palau)',
  '+970 (Palestine, State of)',
  '+507 (Panama)',
  '+675 (Papua New Guinea)',
  '+595 (Paraguay)',
  '+51 (Peru)',
  '+63 (Philippines)',
  '+64 (Pitcairn)',
  '+48 (Poland)',
  '+351 (Portugal)',
  '+1 (Puerto Rico)',
  '+974 (Qatar)',
  '+262 (Reunion)',
  '+40 (Romania)',
  '+7 (Russian Federation)',
  '+250 (Rwanda)',
  '+290 (Saint Helena, Ascension and Tristan da Cunha)',
  '+1 (Saint Kitts and Nevis)',
  '+1 (Saint Lucia)',
  '+508 (Saint Pierre and Miquelon)',
  '+1 (Saint Vincent and the Grenadines)',
  '+685 (Samoa)',
  '+378 (San Marino)',
  '+239 (Sao Tome and Principe)',
  '+966 (Saudi Arabia)',
  '+221 (Senegal)',
  '+381 (Serbia)',
  '+248 (Seychelles)',
  '+232 (Sierra Leone)',
  '+65 (Singapore)',
  '+421 (Slovakia)',
  '+386 (Slovenia)',
  '+677 (Solomon Islands)',
  '+252 (Somalia)',
  '+27 (South Africa)',
  '+500 (South Georgia and the South Sandwich Islands)',
  '+211 (South Sudan)',
  '+34 (Spain)',
  '+94 (Sri Lanka)',
  '+249 (Sudan)',
  '+597 (Suriname)',
  '+47 (Svalbard and Jan Mayen)',
  '+46 (Sweden)',
  '+41 (Switzerland)',
  '+963 (Syrian Arab Republic)',
  '+886 (Taiwan)',
  '+992 (Tajikistan)',
  '+255 (Tanzania, United Republic of)',
  '+66 (Thailand)',
  '+670 (Timor-Leste)',
  '+228 (Togo)',
  '+690 (Tokelau)',
  '+676 (Tonga)',
  '+1 (Trinidad and Tobago)',
  '+216 (Tunisia)',
  '+90 (Türkiye)',
  '+993 (Turkmenistan)',
  '+1 (Turks and Caicos Islands)',
  '+688 (Tuvalu)',
  '+256 (Uganda)',
  '+380 (Ukraine)',
  '+971 (United Arab Emirates)',
  '+44 (United Kingdom)',
  '+1 (United States)',
  '+1 (United States Minor Outlying Islands)',
  '+598 (Uruguay)',
  '+998 (Uzbekistan)',
  '+678 (Vanuatu)',
  '+58 (Venezuela)',
  '+84 (Viet Nam)',
  '+1 (Virgin Islands, British)',
  '+1 (Virgin Islands, U.S.)',
  '+681 (Wallis and Futuna)',
  '+212 (Western Sahara)',
  '+967 (Yemen)',
  '+260 (Zambia)',
  '+263 (Zimbabwe)',
];

/**
 * Merges ORACLE_PHONE_COUNTRY_CODES into public.reference_metadata
 * under key 'oracle_us_locations' -> payload.phoneCountryCodes.
 * @param {string[]} args
 */
export async function main(args) {
  const dryRun = args.includes('--dry-run');
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('missing_database_url_in_env');
  }

  let Client;
  try {
    const require = createRequire(process.cwd() + '/package.json');
    Client = require('pg').Client;
  } catch {
    const require = createRequire('/tmp/db-inspect/');
    Client = require('pg').Client;
  }

  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    console.log(`Connected to DB. Options to migrate: ${ORACLE_PHONE_COUNTRY_CODES.length}`);
    if (dryRun) {
      console.log('Dry-run mode: skipping database write.');
      console.log('Sample options:', ORACLE_PHONE_COUNTRY_CODES.slice(0, 5), '...', ORACLE_PHONE_COUNTRY_CODES.slice(-3));
      return;
    }

    const payloadJson = JSON.stringify(ORACLE_PHONE_COUNTRY_CODES);
    await client.query(
      `
      INSERT INTO public.reference_metadata (key, payload, updated_at)
      VALUES (
        'oracle_us_locations',
        jsonb_build_object('phoneCountryCodes', $1::jsonb),
        now()
      )
      ON CONFLICT (key) DO UPDATE SET
        payload = jsonb_set(
          COALESCE(public.reference_metadata.payload, '{}'::jsonb),
          '{phoneCountryCodes}',
          $1::jsonb,
          true
        ),
        updated_at = now()
      `,
      [payloadJson]
    );

    const verify = await client.query(
      "SELECT jsonb_array_length(payload->'phoneCountryCodes') AS count FROM public.reference_metadata WHERE key = 'oracle_us_locations' LIMIT 1"
    );
    console.log(`✓ Saved phoneCountryCodes to public.reference_metadata (count=${verify.rows[0]?.count ?? 0}).`);
  } finally {
    await client.end();
  }
}

if (process.argv[1]?.endsWith('seed-phone-country-codes.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Migration error: ${err.message}`);
    process.exit(1);
  });
}
