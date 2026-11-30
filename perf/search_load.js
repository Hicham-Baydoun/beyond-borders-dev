// NFR-PER-01 (KAN-70), TC-PER-01-01: 100 users searching for 10 minutes, with 1 to 3 s between searches.
// Pass: search p(95) under 3 s and under 1% failed requests.
//
//   k6 run -e BASE_URL=http://<server>:4000 perf/search_load.js
//
// Point it at Node directly (port 4000), with the load database seeded by server/scripts/seed-load.js. Each
// virtual user sends its own X-Forwarded-For address, so the per-IP flood limit (300 requests a minute) treats
// them as 100 different visitors, as in real life. Through Nginx the header is replaced, so do not test through it.
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    search: { executor: 'constant-vus', vus: Number(__ENV.VUS || 100), duration: __ENV.DURATION || '10m' },
  },
  thresholds: {
    'http_req_duration{name:search}': ['p(95)<3000'],
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['min', 'med', 'avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const BASE = __ENV.BASE_URL || 'http://localhost:4000';
const TERMS = ['', '', 'Load City 1', 'Load City 7', 'Turkey', 'Jordan', 'Greece', 'Italy', 'Load Trip 12', 'Georgia'];
const SORTS = ['date', 'price_asc', 'price_desc', 'popularity'];
const rnd = (n) => Math.floor(Math.random() * n);
const isoInDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export function userHeaders() {
  return { 'X-Forwarded-For': `10.${(__VU >> 16) & 255}.${(__VU >> 8) & 255}.${__VU & 255}` };
}

// Random criteria, like people use the search form: a place or not, dates or not, a budget or not.
export function randomSearch() {
  const q = [];
  const term = TERMS[rnd(TERMS.length)];
  if (term) q.push(`destination=${encodeURIComponent(term)}`);
  if (Math.random() < 0.5) {
    const start = rnd(200);
    q.push(`from=${isoInDays(start)}`, `to=${isoInDays(start + 30 + rnd(90))}`);
  }
  if (Math.random() < 0.3) q.push(`maxPrice=${600 + rnd(9) * 100}`);
  q.push(`travelers=${1 + rnd(3)}`, `sort=${SORTS[rnd(SORTS.length)]}`);
  const res = http.get(`${BASE}/api/v1/search?${q.join('&')}`, { headers: userHeaders(), tags: { name: 'search' } });
  check(res, { 'search answers 200': (r) => r.status === 200 });
  return res;
}

export default function () {
  randomSearch();
  sleep(1 + Math.random() * 2);
}
