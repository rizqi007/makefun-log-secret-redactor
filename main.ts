'use strict';

// Log redactor: three global replacements over the whole text, in order
// (tokens, then emails, then cards), each pass seeing the previous output.
//
// The text is handled as a latin1 string, i.e. one char per input byte.
// Every pattern below is pure ASCII, and UTF-8 multibyte sequences never
// contain bytes below 0x80, so ASCII matches can never start inside a
// non-ASCII character and all other bytes round-trip byte-for-byte
// (including CRLF endings and a missing final newline).

// 1. API tokens: sk_/pk_/mfk_ followed by 12+ of [A-Za-z0-9_-].
//    Case-sensitive, may start inside a word. A failed attempt scans at
//    most 11 tail characters, so this regex is linear-time.
const TOKEN_RE = /(?:sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g;

// 3. Card sequences: 4x4 digits, gaps empty/'-'/' ', word boundary at
//    both ends (JavaScript \b, ASCII word characters). Also linear: a
//    failed attempt looks at most 19 characters ahead.
const CARD_RE = /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g;

function isLetter(c) {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

// 2. Email addresses: [A-Za-z0-9._%+-]+ @ [A-Za-z0-9.-]+ \. [A-Za-z]{2,}
//    Written as a scanner instead of a regex because that pattern
//    backtracks quadratically on long word-character runs (a 40k run
//    with no '@' takes ~2s as a regex). This scanner is linear and
//    reproduces the regex semantics exactly:
//
//    - For a match starting at s, the local part cannot contain '@', so
//      it must be the whole run of local characters ending right before
//      an '@'. The leftmost match therefore belongs to the first '@'
//      (in order) whose preceding local run is non-empty and whose
//      domain matches; its start is that run's start (clamped to the
//      resume position after the previous match).
//    - In the domain, the greedy [A-Za-z0-9.-]+ backtracks from the
//      end, so the split dot is the LAST dot that has at least one
//      domain character before it and at least two letters after it;
//      the trailing letters are then taken maximally.
function redactEmails(text) {
  let at = text.indexOf('@');
  if (at === -1) return text;
  const n = text.length;
  let out = '';     // output built by concatenation (V8 ropes make this
  let found = false; // much cheaper than an array of pieces + join)
  let copied = 0;   // text[copied..] not yet emitted
  let pos = 0;      // resume position: end of the previous match

  while (at !== -1) {
    // Start of the local-character run ending at `at`, not before pos.
    let s = at;
    while (s > pos) {
      const c = text.charCodeAt(s - 1);
      if (isLetter(c) || (c >= 48 && c <= 57) ||
          c === 46 || c === 95 || c === 37 || c === 43 || c === 45) {
        s--;
      } else {
        break;
      }
    }

    let end = -1; // end of match, if this '@' produces one
    if (s < at) {
      const d = at + 1; // domain start
      let dot = -1;     // last usable split dot in the domain run
      for (let i = d; i < n; i++) {
        const c = text.charCodeAt(i);
        if (isLetter(c) || (c >= 48 && c <= 57) || c === 45) {
          continue;
        }
        if (c === 46) { // '.'
          if (i > d && i + 2 < n &&
              isLetter(text.charCodeAt(i + 1)) &&
              isLetter(text.charCodeAt(i + 2))) {
            dot = i;
          }
          continue;
        }
        break; // first character outside the domain set ends the run
      }
      if (dot !== -1) {
        end = dot + 1;
        while (end < n && isLetter(text.charCodeAt(end))) end++;
        found = true;
        out += text.slice(copied, s) + '[EMAIL]';
        copied = end;
        pos = end;
      }
    }

    // A match contains no second '@', so after one we can resume the
    // search at its end; after a failure, at the next character.
    at = text.indexOf('@', end === -1 ? at + 1 : end);
  }

  if (!found) return text;
  return out + text.slice(copied);
}

function redact(text) {
  text = text.replace(TOKEN_RE, '[KEY]');
  text = redactEmails(text);
  text = text.replace(CARD_RE, '[CARD]');
  return text;
}

function main(fs) {
  let names = null;
  try {
    names = fs.readdirSync('/input');
  } catch (err) {
    names = null; // no /input directory: use stdin/stdout
  }
  const inputs = names === null
    ? []
    : names.filter((name) => {
        if (!name.endsWith('.in')) return false;
        try {
          return fs.statSync('/input/' + name).isFile();
        } catch (err) {
          return false;
        }
      });

  if (inputs.length > 0) {
    fs.mkdirSync('/output', { recursive: true });
    for (const name of inputs) {
      const data = fs.readFileSync('/input/' + name, 'latin1');
      const outName = name.slice(0, -3) + '.out';
      fs.writeFileSync('/output/' + outName, redact(data), 'latin1');
    }
  } else {
    const data = fs.readFileSync(0, 'latin1');
    process.stdout.write(redact(data), 'latin1');
  }
}

// Works whether Node loads this .ts file as CommonJS (the default) or
// as an ES module: `require` only exists in the former.
try {
  main(require('node:fs'));
} catch (err) {
  if (typeof require !== 'undefined') throw err;
  import('node:fs').then((mod) => main(mod.default || mod));
}
