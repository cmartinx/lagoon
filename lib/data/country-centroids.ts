export interface CountryCentroid {
  country: string;
  code: string;
  lat: number;
  lng: number;
}

const COUNTRY_ROWS: CountryCentroid[] = [
  { country: 'Afghanistan', code: 'AF', lat: 33.9391, lng: 67.71 },
  { country: 'Albania', code: 'AL', lat: 41.1533, lng: 20.1683 },
  { country: 'Algeria', code: 'DZ', lat: 28.0339, lng: 1.6596 },
  { country: 'Argentina', code: 'AR', lat: -38.4161, lng: -63.6167 },
  { country: 'Armenia', code: 'AM', lat: 40.0691, lng: 45.0382 },
  { country: 'Australia', code: 'AU', lat: -25.2744, lng: 133.7751 },
  { country: 'Austria', code: 'AT', lat: 47.5162, lng: 14.5501 },
  { country: 'Azerbaijan', code: 'AZ', lat: 40.1431, lng: 47.5769 },
  { country: 'Bahrain', code: 'BH', lat: 25.93, lng: 50.6378 },
  { country: 'Bangladesh', code: 'BD', lat: 23.685, lng: 90.3563 },
  { country: 'Belarus', code: 'BY', lat: 53.7098, lng: 27.9534 },
  { country: 'Belgium', code: 'BE', lat: 50.5039, lng: 4.4699 },
  { country: 'Benin', code: 'BJ', lat: 9.3077, lng: 2.3158 },
  { country: 'Bolivia', code: 'BO', lat: -16.2902, lng: -63.5887 },
  { country: 'Bosnia and Herzegovina', code: 'BA', lat: 43.9159, lng: 17.6791 },
  { country: 'Botswana', code: 'BW', lat: -22.3285, lng: 24.6849 },
  { country: 'Brazil', code: 'BR', lat: -14.235, lng: -51.9253 },
  { country: 'Bulgaria', code: 'BG', lat: 42.7339, lng: 25.4858 },
  { country: 'Burkina Faso', code: 'BF', lat: 12.2383, lng: -1.5616 },
  { country: 'Burundi', code: 'BI', lat: -3.3731, lng: 29.9189 },
  { country: 'Cambodia', code: 'KH', lat: 12.5657, lng: 104.991 },
  { country: 'Cameroon', code: 'CM', lat: 7.3697, lng: 12.3547 },
  { country: 'Canada', code: 'CA', lat: 56.1304, lng: -106.3468 },
  { country: 'Central African Republic', code: 'CF', lat: 6.6111, lng: 20.9394 },
  { country: 'Chad', code: 'TD', lat: 15.4542, lng: 18.7322 },
  { country: 'Chile', code: 'CL', lat: -35.6751, lng: -71.543 },
  { country: 'China', code: 'CN', lat: 35.8617, lng: 104.1954 },
  { country: 'Colombia', code: 'CO', lat: 4.5709, lng: -74.2973 },
  { country: 'Congo', code: 'CG', lat: -0.228, lng: 15.8277 },
  { country: 'Democratic Republic of the Congo', code: 'CD', lat: -4.0383, lng: 21.7587 },
  { country: 'Costa Rica', code: 'CR', lat: 9.7489, lng: -83.7534 },
  { country: 'Cote d\'Ivoire', code: 'CI', lat: 7.54, lng: -5.5471 },
  { country: 'Croatia', code: 'HR', lat: 45.1, lng: 15.2 },
  { country: 'Cuba', code: 'CU', lat: 21.5218, lng: -77.7812 },
  { country: 'Cyprus', code: 'CY', lat: 35.1264, lng: 33.4299 },
  { country: 'Czech Republic', code: 'CZ', lat: 49.8175, lng: 15.473 },
  { country: 'Denmark', code: 'DK', lat: 56.2639, lng: 9.5018 },
  { country: 'Djibouti', code: 'DJ', lat: 11.8251, lng: 42.5903 },
  { country: 'Dominican Republic', code: 'DO', lat: 18.7357, lng: -70.1627 },
  { country: 'Ecuador', code: 'EC', lat: -1.8312, lng: -78.1834 },
  { country: 'Egypt', code: 'EG', lat: 26.8206, lng: 30.8025 },
  { country: 'El Salvador', code: 'SV', lat: 13.7942, lng: -88.8965 },
  { country: 'Eritrea', code: 'ER', lat: 15.1794, lng: 39.7823 },
  { country: 'Estonia', code: 'EE', lat: 58.5953, lng: 25.0136 },
  { country: 'Ethiopia', code: 'ET', lat: 9.145, lng: 40.4897 },
  { country: 'Finland', code: 'FI', lat: 61.9241, lng: 25.7482 },
  { country: 'France', code: 'FR', lat: 46.2276, lng: 2.2137 },
  { country: 'Gabon', code: 'GA', lat: -0.8037, lng: 11.6094 },
  { country: 'Gambia', code: 'GM', lat: 13.4432, lng: -15.3101 },
  { country: 'Georgia', code: 'GE', lat: 42.3154, lng: 43.3569 },
  { country: 'Germany', code: 'DE', lat: 51.1657, lng: 10.4515 },
  { country: 'Ghana', code: 'GH', lat: 7.9465, lng: -1.0232 },
  { country: 'Greece', code: 'GR', lat: 39.0742, lng: 21.8243 },
  { country: 'Guatemala', code: 'GT', lat: 15.7835, lng: -90.2308 },
  { country: 'Guinea', code: 'GN', lat: 9.9456, lng: -9.6966 },
  { country: 'Guinea-Bissau', code: 'GW', lat: 11.8037, lng: -15.1804 },
  { country: 'Haiti', code: 'HT', lat: 18.9712, lng: -72.2852 },
  { country: 'Honduras', code: 'HN', lat: 15.2, lng: -86.2419 },
  { country: 'Hungary', code: 'HU', lat: 47.1625, lng: 19.5033 },
  { country: 'Iceland', code: 'IS', lat: 64.9631, lng: -19.0208 },
  { country: 'India', code: 'IN', lat: 20.5937, lng: 78.9629 },
  { country: 'Indonesia', code: 'ID', lat: -0.7893, lng: 113.9213 },
  { country: 'Iran', code: 'IR', lat: 32.4279, lng: 53.688 },
  { country: 'Iraq', code: 'IQ', lat: 33.2232, lng: 43.6793 },
  { country: 'Ireland', code: 'IE', lat: 53.1424, lng: -7.6921 },
  { country: 'Israel', code: 'IL', lat: 31.0461, lng: 34.8516 },
  { country: 'Italy', code: 'IT', lat: 41.8719, lng: 12.5674 },
  { country: 'Jamaica', code: 'JM', lat: 18.1096, lng: -77.2975 },
  { country: 'Japan', code: 'JP', lat: 36.2048, lng: 138.2529 },
  { country: 'Jordan', code: 'JO', lat: 30.5852, lng: 36.2384 },
  { country: 'Kazakhstan', code: 'KZ', lat: 48.0196, lng: 66.9237 },
  { country: 'Kenya', code: 'KE', lat: -0.0236, lng: 37.9062 },
  { country: 'Kuwait', code: 'KW', lat: 29.3117, lng: 47.4818 },
  { country: 'Kyrgyzstan', code: 'KG', lat: 41.2044, lng: 74.7661 },
  { country: 'Laos', code: 'LA', lat: 19.8563, lng: 102.4955 },
  { country: 'Latvia', code: 'LV', lat: 56.8796, lng: 24.6032 },
  { country: 'Lebanon', code: 'LB', lat: 33.8547, lng: 35.8623 },
  { country: 'Lesotho', code: 'LS', lat: -29.61, lng: 28.2336 },
  { country: 'Liberia', code: 'LR', lat: 6.4281, lng: -9.4295 },
  { country: 'Libya', code: 'LY', lat: 26.3351, lng: 17.2283 },
  { country: 'Lithuania', code: 'LT', lat: 55.1694, lng: 23.8813 },
  { country: 'Luxembourg', code: 'LU', lat: 49.8153, lng: 6.1296 },
  { country: 'Madagascar', code: 'MG', lat: -18.7669, lng: 46.8691 },
  { country: 'Malawi', code: 'MW', lat: -13.2543, lng: 34.3015 },
  { country: 'Malaysia', code: 'MY', lat: 4.2105, lng: 101.9758 },
  { country: 'Mali', code: 'ML', lat: 17.5707, lng: -3.9962 },
  { country: 'Mauritania', code: 'MR', lat: 21.0079, lng: -10.9408 },
  { country: 'Mexico', code: 'MX', lat: 23.6345, lng: -102.5528 },
  { country: 'Moldova', code: 'MD', lat: 47.4116, lng: 28.3699 },
  { country: 'Mongolia', code: 'MN', lat: 46.8625, lng: 103.8467 },
  { country: 'Montenegro', code: 'ME', lat: 42.7087, lng: 19.3744 },
  { country: 'Morocco', code: 'MA', lat: 31.7917, lng: -7.0926 },
  { country: 'Mozambique', code: 'MZ', lat: -18.6657, lng: 35.5296 },
  { country: 'Myanmar', code: 'MM', lat: 21.9162, lng: 95.956 },
  { country: 'Namibia', code: 'NA', lat: -22.9576, lng: 18.4904 },
  { country: 'Nepal', code: 'NP', lat: 28.3949, lng: 84.124 },
  { country: 'Netherlands', code: 'NL', lat: 52.1326, lng: 5.2913 },
  { country: 'New Zealand', code: 'NZ', lat: -40.9006, lng: 174.886 },
  { country: 'Nicaragua', code: 'NI', lat: 12.8654, lng: -85.2072 },
  { country: 'Niger', code: 'NE', lat: 17.6078, lng: 8.0817 },
  { country: 'Nigeria', code: 'NG', lat: 9.082, lng: 8.6753 },
  { country: 'North Korea', code: 'KP', lat: 40.3399, lng: 127.5101 },
  { country: 'North Macedonia', code: 'MK', lat: 41.6086, lng: 21.7453 },
  { country: 'Norway', code: 'NO', lat: 60.472, lng: 8.4689 },
  { country: 'Oman', code: 'OM', lat: 21.4735, lng: 55.9754 },
  { country: 'Pakistan', code: 'PK', lat: 30.3753, lng: 69.3451 },
  { country: 'Panama', code: 'PA', lat: 8.538, lng: -80.7821 },
  { country: 'Papua New Guinea', code: 'PG', lat: -6.3149, lng: 143.9555 },
  { country: 'Paraguay', code: 'PY', lat: -23.4425, lng: -58.4438 },
  { country: 'Peru', code: 'PE', lat: -9.19, lng: -75.0152 },
  { country: 'Philippines', code: 'PH', lat: 12.8797, lng: 121.774 },
  { country: 'Poland', code: 'PL', lat: 51.9194, lng: 19.1451 },
  { country: 'Portugal', code: 'PT', lat: 39.3999, lng: -8.2245 },
  { country: 'Qatar', code: 'QA', lat: 25.3548, lng: 51.1839 },
  { country: 'Romania', code: 'RO', lat: 45.9432, lng: 24.9668 },
  { country: 'Russia', code: 'RU', lat: 61.524, lng: 105.3188 },
  { country: 'Rwanda', code: 'RW', lat: -1.9403, lng: 29.8739 },
  { country: 'Saudi Arabia', code: 'SA', lat: 23.8859, lng: 45.0792 },
  { country: 'Senegal', code: 'SN', lat: 14.4974, lng: -14.4524 },
  { country: 'Serbia', code: 'RS', lat: 44.0165, lng: 21.0059 },
  { country: 'Sierra Leone', code: 'SL', lat: 8.4606, lng: -11.7799 },
  { country: 'Singapore', code: 'SG', lat: 1.3521, lng: 103.8198 },
  { country: 'Slovakia', code: 'SK', lat: 48.669, lng: 19.699 },
  { country: 'Slovenia', code: 'SI', lat: 46.1512, lng: 14.9955 },
  { country: 'Somalia', code: 'SO', lat: 5.1521, lng: 46.1996 },
  { country: 'South Africa', code: 'ZA', lat: -30.5595, lng: 22.9375 },
  { country: 'South Korea', code: 'KR', lat: 35.9078, lng: 127.7669 },
  { country: 'South Sudan', code: 'SS', lat: 6.877, lng: 31.307 },
  { country: 'Spain', code: 'ES', lat: 40.4637, lng: -3.7492 },
  { country: 'Sri Lanka', code: 'LK', lat: 7.8731, lng: 80.7718 },
  { country: 'Sudan', code: 'SD', lat: 12.8628, lng: 30.2176 },
  { country: 'Sweden', code: 'SE', lat: 60.1282, lng: 18.6435 },
  { country: 'Switzerland', code: 'CH', lat: 46.8182, lng: 8.2275 },
  { country: 'Syria', code: 'SY', lat: 34.8021, lng: 38.9968 },
  { country: 'Taiwan', code: 'TW', lat: 23.6978, lng: 120.9605 },
  { country: 'Tajikistan', code: 'TJ', lat: 38.861, lng: 71.2761 },
  { country: 'Tanzania', code: 'TZ', lat: -6.369, lng: 34.8888 },
  { country: 'Thailand', code: 'TH', lat: 15.87, lng: 100.9925 },
  { country: 'Tunisia', code: 'TN', lat: 33.8869, lng: 9.5375 },
  { country: 'Turkey', code: 'TR', lat: 38.9637, lng: 35.2433 },
  { country: 'Turkmenistan', code: 'TM', lat: 38.9697, lng: 59.5563 },
  { country: 'Uganda', code: 'UG', lat: 1.3733, lng: 32.2903 },
  { country: 'Ukraine', code: 'UA', lat: 48.3794, lng: 31.1656 },
  { country: 'United Arab Emirates', code: 'AE', lat: 23.4241, lng: 53.8478 },
  { country: 'United Kingdom', code: 'GB', lat: 55.3781, lng: -3.436 },
  { country: 'United States', code: 'US', lat: 39.8283, lng: -98.5795 },
  { country: 'Uruguay', code: 'UY', lat: -32.5228, lng: -55.7658 },
  { country: 'Uzbekistan', code: 'UZ', lat: 41.3775, lng: 64.5853 },
  { country: 'Venezuela', code: 'VE', lat: 6.4238, lng: -66.5897 },
  { country: 'Vietnam', code: 'VN', lat: 14.0583, lng: 108.2772 },
  { country: 'Yemen', code: 'YE', lat: 15.5527, lng: 48.5164 },
  { country: 'Zambia', code: 'ZM', lat: -13.1339, lng: 27.8493 },
  { country: 'Zimbabwe', code: 'ZW', lat: -19.0154, lng: 29.1549 },
];

const byCode = new Map<string, CountryCentroid>();
const byName = new Map<string, CountryCentroid>();

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

for (const row of COUNTRY_ROWS) {
  byCode.set(row.code.toUpperCase(), row);
  byName.set(normalizeText(row.country), row);
}

const NAME_ALIASES: Record<string, string> = {
  usa: 'United States',
  us: 'United States',
  'u s': 'United States',
  uk: 'United Kingdom',
  'u k': 'United Kingdom',
  drc: 'Democratic Republic of the Congo',
  'congo drc': 'Democratic Republic of the Congo',
  'ivory coast': "Cote d'Ivoire",
  'cote divoire': "Cote d'Ivoire",
  czechia: 'Czech Republic',
  'korea north': 'North Korea',
  'korea south': 'South Korea',
  'russian federation': 'Russia',
  'laos pdr': 'Laos',
  palestine: 'Syria',
};

for (const [alias, canonical] of Object.entries(NAME_ALIASES)) {
  const row = byName.get(normalizeText(canonical));
  if (row) {
    byName.set(normalizeText(alias), row);
  }
}

export function getCountryCentroidByCode(code?: string | null): CountryCentroid | null {
  if (!code) return null;
  return byCode.get(code.toUpperCase()) ?? null;
}

export function getCountryCentroidByName(name?: string | null): CountryCentroid | null {
  if (!name) return null;
  const normalized = normalizeText(name);
  if (!normalized) return null;
  return byName.get(normalized) ?? null;
}

export function findCountryCentroidInText(text?: string | null): CountryCentroid | null {
  if (!text) return null;
  const normalized = normalizeText(text);
  if (!normalized) return null;

  const direct = byName.get(normalized);
  if (direct) return direct;

  // Prefer longest-name matches first to avoid short-name false positives.
  const entries = [...byName.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [name, row] of entries) {
    if (normalized.includes(name)) {
      return row;
    }
  }

  return null;
}

export { COUNTRY_ROWS as COUNTRY_CENTROIDS };
