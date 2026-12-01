// Build every word set into its own standalone page, plus a library page.
//   dist/index.html          list of all sets
//   dist/<slug>/index.html   the game for one set (works offline, no other files needed)
//   dist/sets.json           machine-readable list of sets
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadSets } from './lib.mjs';

const DIST = join(ROOT, 'dist');
const TEMPLATE = readFileSync(join(ROOT, 'src', 'template.html'), 'utf8');
const LIBRARY = readFileSync(join(ROOT, 'src', 'library.html'), 'utf8');
const MATH_INDEX = readFileSync(join(ROOT, 'src', 'math-index.html'), 'utf8');

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// JSON that is safe to drop inside a <script> tag.
const scriptJson = v => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

// Top bar on each game page: link home plus a dropdown to jump to another word list.
function setNav(current) {
  const opts = sets.map(s => `<option value="${esc(s.slug)}"${s.slug === current.slug ? ' selected' : ''}>${esc(s.title)}</option>`).join('');
  return `<nav class="setnav"><a class="back" href="../">&larr; All <span class="wide">word </span>sets</a>`
    + `<label class="picker"><span class="sr">Word list</span>`
    + `<select onchange="location.href='../'+encodeURIComponent(this.value)+'/'">${opts}</select></label></nav>`;
}

function fill(tpl, vars) {
  let out = tpl;
  for (const [k, v] of Object.entries(vars)) {
    if (!out.includes(k)) throw new Error(`Template is missing placeholder ${k}`);
    out = out.split(k).join(v);
  }
  return out;
}

let sets;
try {
  sets = loadSets();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
if (!sets.length) {
  console.error('No word sets found in sets/. Add one with: npm run new -- <name>');
  process.exit(1);
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

for (const set of sets) {
  const html = fill(TEMPLATE, {
    '{{PAGE_TITLE}}': esc(`Word Works — ${set.title}`),
    '{{SUBTITLE}}': esc(`${set.title} · ${set.subtitle || `${set.words.length} words`}`),
    '{{BACK_LINK}}': sets.length > 1 ? setNav(set) : '',
    '/*{{SET_JSON}}*/null': scriptJson({ slug: set.slug, title: set.title, words: set.words }),
  });
  mkdirSync(join(DIST, set.slug), { recursive: true });
  writeFileSync(join(DIST, set.slug, 'index.html'), html);
}

const items = sets.map(s => `
      <li>
        <a class="set" href="${esc(s.slug)}/">
          <span class="t">${esc(s.title)}</span>
          ${s.subtitle ? `<span class="s">${esc(s.subtitle)}</span>` : ''}
          <span class="chips"><span class="chip">${s.words.length} words</span>${s.date ? `<span class="chip">${esc(fmtDate(s.date))}</span>` : ''}</span>
        </a>
      </li>`).join('');
writeFileSync(join(DIST, 'index.html'), fill(LIBRARY, { '{{SET_ITEMS}}': items }));

writeFileSync(join(DIST, 'sets.json'), JSON.stringify(
  sets.map(s => ({ slug: s.slug, title: s.title, subtitle: s.subtitle, date: s.date, count: s.words.length, path: `${s.slug}/` })),
  null, 2) + '\n');

// Math block reviews: math/<slug>/index.html pages plus pre-rendered PDFs (npm run math:pdf), copied as-is.
const MATH = join(ROOT, 'math');
const reviews = existsSync(MATH) ? readdirSync(MATH)
  .filter(d => d !== 'gen' && existsSync(join(MATH, d, 'index.html'))) // gen/: the generated practice form, not a review
  .map(slug => {
    const m = readFileSync(join(MATH, slug, 'index.html'), 'utf8').match(/<meta name="review" content='([^']+)'>/);
    if (!m) throw new Error(`math/${slug}/index.html is missing <meta name="review" content='{...}'>`);
    return { slug, ...JSON.parse(m[1]) };
  })
  .sort((a, b) => String(a.block).localeCompare(String(b.block), undefined, { numeric: true }) || a.form.localeCompare(b.form)) : [];
if (reviews.length) {
  cpSync(MATH, join(DIST, 'math'), { recursive: true });
  // Blocks with practice templates (math/practice.js) get a "New practice form" link (math/gen/).
  await import('../math/calc.js');
  await import('../math/practice.js');
  await import('../math/quizzes.js');
  // "Exit quiz reviews: 1.1 · 1.2 · … · Block test review" under a block, from math/quizzes.js
  const quizLinks = (group) => {
    const qs = globalThis.QuizReviews.filter((q) => q.group === group);
    return qs.length ? `<p class="quiz-links">${group === 'le' ? 'Lesson reviews' : 'Exit quiz reviews'}: ${qs.map((q) => `<a href="gen/?quiz=${q.id}">${esc(q.id.replace(/^(rne|le)-/, ''))}</a>`).join(' · ')} · <a href="gen/?test=${group}"><b>Block test review</b></a></p>` : '';
  };
  const genBlocks = new Set(Object.values(globalThis.Practice.kinds).map((k) => (k.lesson.startsWith('RNE') ? 'rne' : k.lesson.startsWith('LE') ? 'le' : k.lesson.split('.')[0])));
  const formList = (rs) => `<ul>${rs.map(r => {
      const pdf = existsSync(join(MATH, 'pdf', `${r.slug}.pdf`));
      return `<li><b>Form ${esc(r.form)}</b><span class="links"><a class="primary" href="${esc(r.slug)}/">Practice</a>`
        + (pdf ? `<a href="pdf/${esc(r.slug)}.pdf" download aria-label="Form ${esc(r.form)} test PDF">Test</a><a href="pdf/${esc(r.slug)}-key.pdf" download aria-label="Form ${esc(r.form)} answer key PDF">Key</a>` : '')
        + `</span></li>`;
    }).join('')}</ul>`;
  // Proportions & Probability blocks 1–5; Linear Equations forms (block "le") go under their own heading below.
  const groups = [...new Set(reviews.map(r => r.block))].filter(b => b !== 'le').map(block => {
    const rs = reviews.filter(r => r.block === block);
    const gen = genBlocks.has(String(block)) ? `<a class="gen-link" href="gen/?block=${block}">New practice form →</a>` : '';
    return `<h2>Block ${block}<small>${esc(rs[0].topic)}</small>${gen}</h2>${quizLinks(String(block))}${formList(rs)}`;
  }).join('\n  ');
  // Rational Numbers & Equations (the class's unit before this book): practice forms only, no reviews.
  const rne = genBlocks.has('rne') ? `\n  <h2>Rational Numbers and Equations<small>Integers, multiplying and dividing rational numbers, solving equations</small><a class="gen-link" href="gen/?block=rne">New practice form →</a></h2>${quizLinks('rne')}` : '';
  // Linear Equations (the class's current book) goes first.
  const le = genBlocks.has('le') ? `<h2>Linear Equations, Block 1<small>Expressions and equations: order of operations through inequalities</small><a class="gen-link" href="gen/?block=le">New practice form →</a></h2>${quizLinks('le')}${formList(reviews.filter(r => r.block === 'le'))}\n  ` : '';
  writeFileSync(join(DIST, 'math', 'index.html'), fill(MATH_INDEX, { '{{REVIEW_GROUPS}}': le + groups + rne }));
}

// Writing practice: writing/ copied as-is, plus every set's words for "use this week's words".
const WRITING = join(ROOT, 'writing');
if (existsSync(WRITING)) {
  cpSync(WRITING, join(DIST, 'writing'), { recursive: true });
  writeFileSync(join(DIST, 'writing', 'words.json'), JSON.stringify(
    sets.map(s => ({ slug: s.slug, title: s.title, words: s.words.map(w => ({ word: w.word, definition: w.definition })) }))) + '\n');
}

// Keep GitHub Pages from running Jekyll over the output.
writeFileSync(join(DIST, '.nojekyll'), '');

console.log(`Built ${reviews.length} math review page${reviews.length === 1 ? '' : 's'} into dist/math/`);
console.log(`Built ${sets.length} word set${sets.length === 1 ? '' : 's'} into dist/:`);
for (const s of sets) console.log(`  dist/${s.slug}/index.html  (${s.title}, ${s.words.length} words)`);
